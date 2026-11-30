// services/messageService.js
// The only place that writes Message rows for user-authored content.
// Used by REST handlers and the WebSocket handler so both paths enforce the same rules.
import { prisma } from "../config/prisma.js";
import { isConversationMember, isUuid } from "./access.js";
import { attachToMessage, deleteForMessage } from "./attachmentService.js";
import { expiryFor } from "./expiryService.js";
import { notExpired } from "../utils/disappearing.js";
import { HttpError, ValidationError } from "../utils/validate.js";
import { clampLimit, decodeCursor, encodeCursor, groupReactions, validateEmoji } from "../utils/messageFormat.js";

const SENDER_SELECT = { id: true, name: true, username: true };

export const MESSAGE_INCLUDE = {
  sender: { select: SENDER_SELECT },
  replyTo: { include: { sender: { select: { name: true } } } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: "asc" } },
  attachments: { select: { id: true, kind: true, mime: true, size: true, originalName: true }, orderBy: { createdAt: "asc" } },
  poll: { include: { options: { orderBy: { position: "asc" }, include: { votes: { select: { userId: true } } } } } },
};

const notFound = () => new HttpError(404, "Message not found");

/**
 * Creates a message, idempotently when a clientId is supplied.
 * @returns {{message: object, duplicate: boolean}}
 */
export const createMessage = async ({ senderId, conversationId, text, clientId = null, replyToId = null, attachmentIds = [], forwarded = false, poll = null }) => {
  const findByClientId = () =>
    prisma.message.findUnique({ where: { senderId_clientId: { senderId, clientId } }, include: MESSAGE_INCLUDE });

  if (clientId) {
    const existing = await findByClientId();
    if (existing) {
      if (existing.conversationId !== conversationId) throw new ValidationError("clientId was already used");
      return { message: existing, duplicate: true };
    }
  }

  if (replyToId) {
    if (!isUuid(replyToId)) throw new ValidationError("Invalid reply target");
    const target = await prisma.message.findFirst({ where: { id: replyToId, conversationId }, select: { id: true } });
    if (!target) throw new ValidationError("Reply target is not in this conversation");
  }

  try {
    const now = new Date();
    const expiresAt = await expiryFor(conversationId, now);
    if (attachmentIds.length > 0 || poll) {
      // Message, attachment claim and bookkeeping commit together or not at all.
      const message = await prisma.$transaction(async (tx) => {
        const created = await tx.message.create({
          data: {
            text, senderId, conversationId, clientId, replyToId, forwarded, expiresAt,
            ...(poll ? { poll: { create: { question: poll.question, multiple: poll.multiple, options: { create: poll.options.map((t, position) => ({ text: t, position })) } } } } : {}),
          },
        });
        await attachToMessage(tx, senderId, created.id, attachmentIds);
        await tx.conversation.update({ where: { id: conversationId }, data: { updatedAt: now } });
        await tx.conversationParticipant.updateMany({ where: { conversationId, userId: senderId }, data: { lastReadAt: now } });
        return tx.message.findUnique({ where: { id: created.id }, include: MESSAGE_INCLUDE });
      });
      return { message, duplicate: false };
    }
    const [message] = await prisma.$transaction([
      prisma.message.create({
        data: { text, senderId, conversationId, clientId, replyToId, forwarded, expiresAt },
        include: MESSAGE_INCLUDE,
      }),
      prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: now } }),
      // Sending implies the sender has read everything up to now.
      prisma.conversationParticipant.updateMany({
        where: { conversationId, userId: senderId },
        data: { lastReadAt: now },
      }),
    ]);
    return { message, duplicate: false };
  } catch (err) {
    // Two concurrent sends with the same clientId: the loser returns the winner's row.
    if (err.code === "P2002" && clientId) {
      const existing = await findByClientId();
      if (existing) return { message: existing, duplicate: true };
    }
    throw err;
  }
};

const loadOwnedMessage = async (userId, messageId) => {
  if (!isUuid(messageId)) throw notFound();
  const message = await prisma.message.findUnique({ where: { id: messageId } });
  // Same error for "missing", "not yours" and "no longer a member" so IDs cannot be probed.
  if (!message || message.senderId !== userId || message.deletedAt) throw notFound();
  if (!(await isConversationMember(userId, message.conversationId))) throw notFound();
  return message;
};

export const editMessage = async (userId, messageId, text) => {
  await loadOwnedMessage(userId, messageId);
  return prisma.message.update({
    where: { id: messageId },
    data: { text, editedAt: new Date() },
    include: MESSAGE_INCLUDE,
  });
};

/** Soft delete: the row stays (replies and ordering keep working) but the text is erased. */
export const deleteMessage = async (userId, messageId) => {
  await loadOwnedMessage(userId, messageId);
  const updated = await prisma.message.update({
    where: { id: messageId },
    data: { text: "", deletedAt: new Date(), fileUrl: null },
    include: MESSAGE_INCLUDE,
  });
  await deleteForMessage(messageId); // remove the stored files too
  return { ...updated, attachments: [] };
};

/** Adds the reaction, or removes it if this user already reacted with the same emoji. */
export const toggleReaction = async (userId, messageId, emojiRaw) => {
  const emoji = validateEmoji(emojiRaw);
  if (!isUuid(messageId)) throw notFound();
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, conversationId: true, deletedAt: true },
  });
  if (!message || message.deletedAt || !(await isConversationMember(userId, message.conversationId))) throw notFound();

  const key = { messageId_userId_emoji: { messageId, userId, emoji } };
  const existing = await prisma.messageReaction.findUnique({ where: key });
  if (existing) {
    await prisma.messageReaction.deleteMany({ where: { messageId, userId, emoji } });
  } else {
    try {
      await prisma.messageReaction.create({ data: { messageId, userId, emoji } });
    } catch (err) {
      if (err.code !== "P2002") throw err; // concurrent duplicate: already reacted
    }
  }

  const rows = await prisma.messageReaction.findMany({
    where: { messageId },
    select: { emoji: true, userId: true },
    orderBy: { createdAt: "asc" },
  });
  return { conversationId: message.conversationId, messageId, reactions: groupReactions(rows) };
};

export const markConversationRead = async (userId, conversationId) => {
  const lastReadAt = new Date();
  const { count } = await prisma.conversationParticipant.updateMany({
    where: { userId, conversationId },
    data: { lastReadAt },
  });
  if (count === 0) throw new HttpError(404, "Conversation not found");
  return lastReadAt;
};

/** One page of history, newest page first, returned in ascending order. */
export const listMessages = async ({ conversationId, cursor, limit }) => {
  const take = clampLimit(limit);
  const after = decodeCursor(cursor);

  const rows = await prisma.message.findMany({
    where: {
      conversationId,
      AND: [
        notExpired(),
        ...(after ? [{ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }] : []),
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    include: MESSAGE_INCLUDE,
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const nextCursor = hasMore ? encodeCursor(page[page.length - 1]) : null;
  return { messages: page.reverse(), nextCursor };
};

/** Everything created, edited or deleted since `since` across the user's conversations (reconnect recovery). */
export const listChangesSince = async (userId, since, max = 500) => {
  const rows = await prisma.message.findMany({
    where: {
      conversation: { participants: { some: { userId } } },
      AND: [notExpired(), { OR: [{ createdAt: { gt: since } }, { editedAt: { gt: since } }, { deletedAt: { gt: since } }] }],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: max + 1,
    include: MESSAGE_INCLUDE,
  });
  const truncated = rows.length > max;
  return { messages: truncated ? rows.slice(0, max) : rows, truncated };
};

/** Map<conversationId, unreadCount> for every conversation the user belongs to. */
export const getUnreadCounts = async (userId) => {
  const rows = await prisma.$queryRaw`
    SELECT m."conversationId" AS "conversationId", COUNT(*)::int AS "count"
    FROM "Message" m
    JOIN "ConversationParticipant" cp
      ON cp."conversationId" = m."conversationId" AND cp."userId" = ${userId}
    WHERE m."senderId" <> ${userId}
      AND m."deletedAt" IS NULL
      AND (m."expiresAt" IS NULL OR m."expiresAt" > NOW())
      AND m."createdAt" > cp."lastReadAt"
    GROUP BY m."conversationId"`;
  return new Map(rows.map((r) => [r.conversationId, Number(r.count)]));
};
