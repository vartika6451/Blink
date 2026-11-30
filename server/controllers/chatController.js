import { prisma } from "../config/prisma.js";
import { clients } from "../socket/registry.js";
import { triggerAIReplyIfNeeded, broadcastEmotionUpdate } from "../socket/socketHandler.js";
import { broadcastToConversation } from "../services/realtime.js";
import {
  createMessage,
  editMessage,
  deleteMessage,
  toggleReaction,
  markConversationRead,
  listMessages,
  listChangesSince,
  getUnreadCounts,
} from "../services/messageService.js";
import { serializeMessage, validateClientId, validateAttachmentIds, resolveMessageText } from "../utils/messageFormat.js";
import { listMedia } from "../services/attachmentService.js";
import { getPrivacyMap, getPrivacy } from "../services/privacyService.js";
import { expiryFor } from "../services/expiryService.js";
import { createPoll, vote, closePoll } from "../services/pollService.js";
import { validateTtl } from "../utils/disappearing.js";
import { setPinned, listPins, setStarred, starredIdsFor, listStarred, forwardMessage } from "../services/messageActionService.js";
import { canSeeReadTime, presenceFor } from "../utils/privacy.js";
import { assertDirectMessagingAllowed, isBlockedEitherWay } from "../services/friendService.js";
import { classifyEmotion } from "../utils/emotionClassifier.js";
import { isConversationMember, isUuid } from "../services/access.js";
import { BOT_USERNAMES } from "../utils/bots.js";
import {
  ValidationError,
  requireString,
  validateMessageText,
  validateDate,
} from "../utils/validate.js";

const SENDER_SELECT = { id: true, name: true, username: true };
const CALL_TYPES = ["audio", "video"];
const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;
const SCHEDULE_CLOCK_SKEW_MS = 5000;

const validateScheduleTime = (value) => {
  const date = validateDate(value, "scheduledAt");
  const delta = date.getTime() - Date.now();
  if (delta < -SCHEDULE_CLOCK_SKEW_MS) throw new ValidationError("scheduledAt must be in the future");
  if (delta > MAX_SCHEDULE_AHEAD_MS) throw new ValidationError("scheduledAt must be within one year");
  return date;
};

export const getConversations = async (req, res, next) => {
  const userId = req.user.id;

  try {
    const conversations = await prisma.conversation.findMany({
      where: { participants: { some: { userId } } },
      include: {
        participants: {
          where: { userId: { not: userId } },
          take: 1, // direct chats have exactly one other person; groups do not use it
          include: { user: { select: { id: true, name: true, username: true, profileImage: true } } },
        },
        messages: { where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, orderBy: { createdAt: "desc" }, take: 1 },
        _count: { select: { participants: true } },
      },
      orderBy: { updatedAt: "desc" },
    });

    const unreadByConversation = await getUnreadCounts(userId);
    // Privacy settings of everyone shown as "the other person" plus the caller.
    const otherIds = conversations.filter((c) => c.type !== "GROUP").map((c) => c.participants.find((p) => p.userId !== userId)?.userId).filter(Boolean);
    const privacy = await getPrivacyMap([userId, ...otherIds]);

    const formattedConversations = conversations.map((c) => {
      const base = {
        id: c.id,
        lastMessage: c.messages[0] ? (c.messages[0].deletedAt ? "Message deleted" : c.messages[0].text || "📎 Attachment") : "No messages yet",
        updatedAt: c.updatedAt.toISOString(),
        unread: unreadByConversation.get(c.id) || 0,
        disappearAfterSeconds: c.disappearAfterSeconds || null,
      };

      if (c.type === "GROUP") {
        // The client renders chats through `user`, so a group presents itself in that shape.
        return {
          ...base,
          isGroup: true,
          memberCount: c._count.participants,
          description: c.description,
          user: { id: c.id, name: c.title || "Group", username: "group", status: "online", profileImage: c.imageUrl || "" },
          peerLastReadAt: null,
        };
      }

      const otherUser = c.participants.find((p) => p.userId !== userId)?.user;
      const otherPrivacy = privacy.get(otherUser?.id) || { readReceipts: true, showOnline: true };
      const isBot = BOT_USERNAMES.includes(otherUser?.username);
      const presence = isBot ? "online" : presenceFor(clients.has(otherUser?.id), otherPrivacy);
      return {
        ...base,
        isGroup: false,
        user: {
          id: otherUser?.id || "unknown",
          name: otherUser?.name || "Blink User",
          username: otherUser?.username || "blinkuser",
          status: presence,
          profileImage: otherUser?.profileImage || "",
        },
        // When the other participant last opened the conversation; drives the "Seen" marker.
        // Hidden unless both people share read receipts.
        peerLastReadAt: canSeeReadTime(privacy.get(userId), otherPrivacy)
          ? c.participants.find((p) => p.userId !== userId)?.lastReadAt?.toISOString() || null
          : null,
      };
    });

    return res.status(200).json({ success: true, conversations: formattedConversations });
  } catch (error) {
    return next(error);
  }
};

// Route is guarded by requireMembership().
export const getMessages = async (req, res, next) => {
  try {
    const { messages, nextCursor } = await listMessages({
      conversationId: req.params.conversationId,
      cursor: req.query.cursor,
      limit: req.query.limit,
    });
    // Stars are personal, so they are looked up for this caller instead of being part of the shared message.
    const starredIds = await starredIdsFor(req.user.id, messages.map((m) => m.id));
    return res.status(200).json({ success: true, messages: messages.map(serializeMessage), nextCursor, starredIds });
  } catch (error) {
    return next(error);
  }
};

export const sendMessage = async (req, res, next) => {
  const senderId = req.user.id;

  try {
    const attachmentIds = validateAttachmentIds(req.body?.attachmentIds);
    const text = resolveMessageText(req.body?.text, attachmentIds);
    const clientId = validateClientId(req.body?.clientId);
    const { conversationId, recipientId, replyToId } = req.body || {};
    let activeConversationId;

    if (conversationId) {
      if (!(await isConversationMember(senderId, conversationId))) {
        return res.status(404).json({ success: false, message: "Conversation not found" });
      }
      await assertDirectMessagingAllowed(senderId, conversationId);
      activeConversationId = conversationId;
    } else if (recipientId) {
      if (!isUuid(recipientId) || recipientId === senderId) {
        return res.status(400).json({ success: false, message: "Invalid recipient" });
      }
      if (await isBlockedEitherWay(senderId, recipientId)) {
        return res.status(404).json({ success: false, message: "Recipient not found" });
      }
      const recipient = await prisma.user.findUnique({ where: { id: recipientId }, select: { id: true } });
      if (!recipient) {
        return res.status(404).json({ success: false, message: "Recipient not found" });
      }

      // Reuse an existing two-person conversation only (never a larger conversation).
      const candidates = await prisma.conversation.findMany({
        where: {
          type: "DIRECT",
          AND: [{ participants: { some: { userId: senderId } } }, { participants: { some: { userId: recipientId } } }],
        },
        select: { id: true, _count: { select: { participants: true } } },
      });
      const existing = candidates.find((c) => c._count.participants === 2);

      if (existing) {
        activeConversationId = existing.id;
      } else {
        const created = await prisma.conversation.create({
          data: { type: "DIRECT", participants: { create: [{ userId: senderId }, { userId: recipientId }] } },
        });
        activeConversationId = created.id;
      }
    } else {
      return res.status(400).json({ success: false, message: "Conversation ID or Recipient ID is required" });
    }

    const { message, duplicate } = await createMessage({
      senderId,
      conversationId: activeConversationId,
      text,
      clientId,
      replyToId: replyToId || null,
      attachmentIds,
    });
    const serialized = serializeMessage(message);

    // A retried request returns the original message without broadcasting or triggering bots again.
    if (!duplicate) {
      await broadcastToConversation(activeConversationId, { type: "NEW_MESSAGE", payload: serialized });
      broadcastEmotionUpdate(activeConversationId);
      if (text) triggerAIReplyIfNeeded(activeConversationId, text, senderId);
    }

    return res
      .status(duplicate ? 200 : 201)
      .json({ success: true, message: "Message processed successfully", newMessage: serialized, duplicate });
  } catch (error) {
    return next(error);
  }
};

export const updateMessage = async (req, res, next) => {
  try {
    const text = validateMessageText(req.body?.text);
    const updated = serializeMessage(await editMessage(req.user.id, req.params.messageId, text));
    await broadcastToConversation(updated.conversationId, { type: "MESSAGE_UPDATED", payload: updated });
    return res.status(200).json({ success: true, message: updated });
  } catch (error) {
    return next(error);
  }
};

export const removeMessage = async (req, res, next) => {
  try {
    const deleted = serializeMessage(await deleteMessage(req.user.id, req.params.messageId));
    await broadcastToConversation(deleted.conversationId, { type: "MESSAGE_DELETED", payload: deleted });
    return res.status(200).json({ success: true, message: deleted });
  } catch (error) {
    return next(error);
  }
};

export const reactToMessage = async (req, res, next) => {
  try {
    const result = await toggleReaction(req.user.id, req.params.messageId, req.body?.emoji);
    await broadcastToConversation(result.conversationId, { type: "REACTION_UPDATED", payload: result });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
};

// Route is guarded by requireMembership().
export const markRead = async (req, res, next) => {
  try {
    const { conversationId } = req.params;
    const lastReadAt = await markConversationRead(req.user.id, conversationId);
    // Unread counts are always kept; other people are only told when the reader shares read receipts.
    if ((await getPrivacy(req.user.id)).readReceipts) {
      await broadcastToConversation(
        conversationId,
        { type: "READ", payload: { conversationId, userId: req.user.id, lastReadAt } },
        { exceptUserId: req.user.id }
      );
    }
    return res.status(200).json({ success: true, lastReadAt });
  } catch (error) {
    return next(error);
  }
};

/** Reconnect recovery: everything that changed since the client's last known time. */
export const syncChanges = async (req, res, next) => {
  try {
    const since = validateDate(req.query.since, "since");
    // Never look back further than 7 days; older gaps are served by normal pagination.
    const floor = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const { messages, truncated } = await listChangesSince(req.user.id, since < floor ? floor : since);
    return res.status(200).json({
      success: true,
      messages: messages.map(serializeMessage),
      truncated,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- scheduled messages

export const scheduleMessage = async (req, res, next) => {
  const senderId = req.user.id;
  try {
    const text = validateMessageText(req.body?.text);
    const scheduledAt = validateScheduleTime(req.body?.scheduledAt);
    const { conversationId } = req.body || {};

    if (!(await isConversationMember(senderId, conversationId))) {
      return res.status(404).json({ success: false, message: "Conversation not found" });
    }

    const scheduledMessage = await prisma.scheduledMessage.create({
      data: { text, senderId, conversationId, scheduledAt },
      include: { sender: { select: SENDER_SELECT } },
    });

    return res.status(201).json({ success: true, message: "Message scheduled successfully", scheduledMessage });
  } catch (error) {
    return next(error);
  }
};

// A scheduled message is private to its author until it is delivered.
export const getScheduledMessages = async (req, res, next) => {
  try {
    const scheduledMessages = await prisma.scheduledMessage.findMany({
      where: { conversationId: req.params.conversationId, senderId: req.user.id, isSent: false },
      orderBy: { scheduledAt: "asc" },
      include: { sender: { select: SENDER_SELECT } },
    });
    return res.status(200).json({ success: true, scheduledMessages });
  } catch (error) {
    return next(error);
  }
};

export const deleteScheduledMessage = async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) return res.status(404).json({ success: false, message: "Scheduled message not found" });
    const { count } = await prisma.scheduledMessage.deleteMany({
      where: { id: req.params.id, senderId: req.user.id, isSent: false },
    });
    if (count === 0) return res.status(404).json({ success: false, message: "Scheduled message not found" });
    return res.status(200).json({ success: true, message: "Scheduled message cancelled successfully" });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- scheduled calls

export const scheduleCall = async (req, res, next) => {
  const hostId = req.user.id;
  try {
    const title = requireString(req.body?.title, "Title", { max: 100 });
    const scheduledAt = validateScheduleTime(req.body?.scheduledAt);
    const { conversationId, callType } = req.body || {};
    if (!CALL_TYPES.includes(callType)) throw new ValidationError("callType must be 'audio' or 'video'");

    if (!(await isConversationMember(hostId, conversationId))) {
      return res.status(404).json({ success: false, message: "Conversation not found" });
    }

    const scheduledCall = await prisma.scheduledCall.create({
      data: { title, callType, hostId, conversationId, scheduledAt },
      include: { host: { select: SENDER_SELECT } },
    });

    const announcement = await prisma.message.create({
      data: {
        text: `📅 Scheduled a call: "${title}" (${callType}) for ${scheduledAt.toUTCString()}`,
        senderId: hostId,
        conversationId,
        expiresAt: await expiryFor(conversationId),
      },
      include: { sender: { select: SENDER_SELECT } },
    });

    await broadcastToConversation(conversationId, {
      type: "NEW_MESSAGE",
      payload: {
        id: announcement.id,
        conversationId,
        senderId: hostId,
        text: announcement.text,
        createdAt: announcement.createdAt,
        sender: announcement.sender,
      },
    });

    return res.status(201).json({ success: true, message: "Call scheduled successfully", scheduledCall });
  } catch (error) {
    return next(error);
  }
};

export const getScheduledCalls = async (req, res, next) => {
  try {
    const scheduledCalls = await prisma.scheduledCall.findMany({
      where: { conversationId: req.params.conversationId, status: "SCHEDULED" },
      orderBy: { scheduledAt: "asc" },
      include: { host: { select: SENDER_SELECT } },
    });
    return res.status(200).json({ success: true, scheduledCalls });
  } catch (error) {
    return next(error);
  }
};

export const deleteScheduledCall = async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) return res.status(404).json({ success: false, message: "Scheduled call not found" });
    const { count } = await prisma.scheduledCall.deleteMany({
      where: { id: req.params.id, hostId: req.user.id, status: "SCHEDULED" },
    });
    if (count === 0) return res.status(404).json({ success: false, message: "Scheduled call not found" });
    return res.status(200).json({ success: true, message: "Scheduled call cancelled successfully" });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- emotion

export const getConversationEmotion = async (req, res, next) => {
  try {
    const messages = await prisma.message.findMany({
      where: { conversationId: req.params.conversationId },
      orderBy: { createdAt: "desc" },
      take: 15,
      include: { sender: { select: { name: true } } },
    });

    if (messages.length === 0) {
      return res.status(200).json({ success: true, emotion: "friendly", confidence: 1.0 });
    }

    const history = messages.reverse().map((msg) => ({ sender: msg.sender.name, text: msg.text }));
    const result = await classifyEmotion(history);

    return res.status(200).json({ success: true, emotion: result.emotion, confidence: result.confidence });
  } catch (error) {
    return next(error);
  }
};

// Route is guarded by requireMembership().
export const getConversationMedia = async (req, res, next) => {
  try {
    const kind = ["IMAGE", "VIDEO", "AUDIO", "DOCUMENT"].includes(req.query.kind) ? req.query.kind : undefined;
    const result = await listMedia(req.params.conversationId, { kind, cursor: req.query.cursor, limit: req.query.limit });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
};

export const pinMessage = async (req, res, next) => {
  try {
    const result = await setPinned(req.user.id, req.params.messageId, req.body?.pinned !== false);
    await broadcastToConversation(result.conversationId, { type: "PIN_UPDATED", payload: result });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
};

// Route is guarded by requireMembership().
export const getPins = async (req, res, next) => {
  try {
    const pins = await listPins(req.params.conversationId);
    return res.status(200).json({ success: true, pins: pins.map(serializeMessage) });
  } catch (error) {
    return next(error);
  }
};

export const starMessage = async (req, res, next) => {
  try {
    return res.status(200).json({ success: true, ...(await setStarred(req.user.id, req.params.messageId, req.body?.starred)) });
  } catch (error) {
    return next(error);
  }
};

export const getStarred = async (req, res, next) => {
  try {
    const { items, nextCursor } = await listStarred(req.user.id, { cursor: req.query.cursor, limit: req.query.limit });
    return res.status(200).json({
      success: true,
      nextCursor,
      items: items.map((m) => ({
        message: serializeMessage(m),
        conversation: {
          id: m.conversation.id,
          isGroup: m.conversation.type === "GROUP",
          name: m.conversation.type === "GROUP" ? m.conversation.title || "Group" : m.conversation.participants[0]?.user?.name || "Chat",
        },
      })),
    });
  } catch (error) {
    return next(error);
  }
};

export const forward = async (req, res, next) => {
  try {
    const results = await forwardMessage(req.user.id, req.params.messageId, req.body?.conversationIds);
    for (const { conversationId, message } of results) {
      await broadcastToConversation(conversationId, { type: "NEW_MESSAGE", payload: serializeMessage(message) });
    }
    return res.status(201).json({ success: true, forwardedTo: results.map((r) => r.conversationId) });
  } catch (error) {
    return next(error);
  }
};

/** Direct chats: either person. Groups: owner or admin. */
export const setDisappearing = async (req, res, next) => {
  try {
    const seconds = validateTtl(req.body?.seconds ?? null);
    const { conversationId } = req.params;
    const membership = await prisma.conversationParticipant.findUnique({
      where: { userId_conversationId: { userId: req.user.id, conversationId } },
      include: { conversation: { select: { type: true } } },
    });
    if (!membership) return res.status(404).json({ success: false, message: "Conversation not found" });
    if (membership.conversation.type === "GROUP" && membership.role === "MEMBER") {
      return res.status(403).json({ success: false, message: "Only group admins can change the disappearing messages timer" });
    }
    await prisma.conversation.update({ where: { id: conversationId }, data: { disappearAfterSeconds: seconds } });
    await broadcastToConversation(conversationId, { type: "CONVERSATION_SETTINGS", payload: { conversationId, disappearAfterSeconds: seconds } });
    return res.status(200).json({ success: true, disappearAfterSeconds: seconds });
  } catch (error) {
    return next(error);
  }
};

export const sendPoll = async (req, res, next) => {
  try {
    const { message, duplicate } = await createPoll(req.user.id, { ...(req.body || {}), clientId: validateClientId(req.body?.clientId) });
    const serialized = serializeMessage(message);
    if (!duplicate) await broadcastToConversation(serialized.conversationId, { type: "NEW_MESSAGE", payload: serialized });
    return res.status(duplicate ? 200 : 201).json({ success: true, newMessage: serialized, duplicate });
  } catch (error) {
    return next(error);
  }
};

export const votePoll = async (req, res, next) => {
  try {
    const result = await vote(req.user.id, req.params.pollId, req.body?.optionIds);
    await broadcastToConversation(result.conversationId, { type: "POLL_UPDATED", payload: result });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
};

export const endPoll = async (req, res, next) => {
  try {
    const result = await closePoll(req.user.id, req.params.pollId);
    await broadcastToConversation(result.conversationId, { type: "POLL_UPDATED", payload: result });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
};
