// services/messageActionService.js
// Pin (shared), star (private) and forward.
import { prisma } from "../config/prisma.js";
import { isUuid } from "./access.js";
import { assertDirectMessagingAllowed } from "./friendService.js";
import { createMessage, MESSAGE_INCLUDE } from "./messageService.js";
import { HttpError, ValidationError } from "../utils/validate.js";
import { clampLimit, decodeCursor, encodeCursor } from "../utils/messageFormat.js";
import { MAX_PINS_PER_CONVERSATION, canPin, validateForwardTargets } from "../utils/messageActionRules.js";

const notFound = () => new HttpError(404, "Message not found");

/** Loads a message the user may see: not deleted, and they are a member of its conversation. */
const loadVisibleMessage = async (userId, messageId) => {
  if (!isUuid(messageId)) throw notFound();
  const message = await prisma.message.findUnique({ where: { id: messageId } });
  if (!message || message.deletedAt) throw notFound();
  const membership = await prisma.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId, conversationId: message.conversationId } },
    include: { conversation: { select: { type: true } } },
  });
  if (!membership) throw notFound();
  return { message, membership };
};

// ---------------------------------------------------------------- pins

export const setPinned = async (userId, messageId, pinned) => {
  const { message, membership } = await loadVisibleMessage(userId, messageId);
  if (!canPin(membership.conversation.type, membership.role)) throw new HttpError(403, "Only group admins can pin messages");

  if (!pinned) {
    await prisma.messagePin.deleteMany({ where: { messageId } });
    return { conversationId: message.conversationId, messageId, pinned: false };
  }

  const count = await prisma.messagePin.count({ where: { conversationId: message.conversationId } });
  if (count >= MAX_PINS_PER_CONVERSATION) throw new HttpError(409, `You can pin up to ${MAX_PINS_PER_CONVERSATION} messages. Unpin one first.`);
  try {
    await prisma.messagePin.create({ data: { messageId, conversationId: message.conversationId, pinnedById: userId } });
  } catch (err) {
    if (err.code !== "P2002") throw err; // already pinned: fine
  }
  return { conversationId: message.conversationId, messageId, pinned: true };
};

/** Pinned messages of a conversation, newest pin first. The route guard has confirmed membership. */
export const listPins = async (conversationId) => {
  const rows = await prisma.messagePin.findMany({
    where: { conversationId, message: { deletedAt: null } },
    orderBy: { pinnedAt: "desc" },
    include: { message: { include: MESSAGE_INCLUDE } },
  });
  return rows.map((r) => r.message);
};

// ---------------------------------------------------------------- stars

export const setStarred = async (userId, messageId, starred) => {
  if (typeof starred !== "boolean") throw new ValidationError("starred must be true or false");
  await loadVisibleMessage(userId, messageId);
  if (starred) {
    try {
      await prisma.messageBookmark.create({ data: { userId, messageId } });
    } catch (err) {
      if (err.code !== "P2002") throw err;
    }
  } else {
    await prisma.messageBookmark.deleteMany({ where: { userId, messageId } });
  }
  return { messageId, starred };
};

/** Which of these messages has the user starred? */
export const starredIdsFor = async (userId, messageIds) => {
  if (messageIds.length === 0) return [];
  const rows = await prisma.messageBookmark.findMany({ where: { userId, messageId: { in: messageIds } }, select: { messageId: true } });
  return rows.map((r) => r.messageId);
};

/** Only messages in conversations the user is still a member of, and not deleted. */
export const listStarred = async (userId, { cursor, limit }) => {
  const take = clampLimit(limit);
  const after = decodeCursor(cursor);
  const rows = await prisma.messageBookmark.findMany({
    where: {
      userId,
      message: { deletedAt: null, conversation: { participants: { some: { userId } } } },
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    include: {
      message: {
        include: {
          ...MESSAGE_INCLUDE,
          conversation: { select: { id: true, type: true, title: true, participants: { where: { userId: { not: userId } }, take: 1, select: { user: { select: { name: true } } } } } },
        },
      },
    },
  });
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return { items: page.map((r) => r.message), nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null };
};

// ---------------------------------------------------------------- forward

/**
 * Copies a text message into up to five other conversations the user belongs to.
 * @returns {Promise<Array<{conversationId: string, message: object}>>}
 */
export const forwardMessage = async (userId, messageId, targets) => {
  const ids = validateForwardTargets(targets);
  const { message } = await loadVisibleMessage(userId, messageId);
  if (!message.text) throw new ValidationError("Only text messages can be forwarded for now");

  const results = [];
  for (const conversationId of ids) {
    const membership = isUuid(conversationId)
      ? await prisma.conversationParticipant.findUnique({ where: { userId_conversationId: { userId, conversationId } }, select: { id: true } })
      : null;
    if (!membership) throw new HttpError(404, "Conversation not found");
    await assertDirectMessagingAllowed(userId, conversationId);
  }
  for (const conversationId of ids) {
    const { message: created } = await createMessage({ senderId: userId, conversationId, text: message.text, forwarded: true });
    results.push({ conversationId, message: created });
  }
  return results;
};
