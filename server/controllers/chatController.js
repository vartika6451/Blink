import { prisma } from "../config/prisma.js";
import { sendMessageToUser, clients, triggerAIReplyIfNeeded } from "../socket/socketHandler.js";
import { classifyEmotion } from "../utils/emotionClassifier.js";
import { isConversationMember, getConversationMemberIds, isUuid } from "../services/access.js";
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

const broadcastToConversation = async (conversationId, payload) => {
  const memberIds = await getConversationMemberIds(conversationId);
  memberIds.forEach((id) => sendMessageToUser(id, payload));
};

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
          include: { user: { select: { id: true, name: true, username: true, profileImage: true } } },
        },
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: { updatedAt: "desc" },
    });

    const formattedConversations = conversations.map((c) => {
      const otherUser = c.participants[0]?.user;
      const lastMsg = c.messages[0];
      const isOnline = clients.has(otherUser?.id) || BOT_USERNAMES.includes(otherUser?.username);

      return {
        id: c.id,
        user: {
          id: otherUser?.id || "unknown",
          name: otherUser?.name || "Blink User",
          username: otherUser?.username || "blinkuser",
          status: isOnline ? "online" : "offline",
          profileImage: otherUser?.profileImage || "",
        },
        lastMessage: lastMsg ? lastMsg.text : "No messages yet",
        updatedAt: c.updatedAt.toISOString(),
        unread: 0, // Real unread counts arrive with read receipts (Stage 3).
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
    const messages = await prisma.message.findMany({
      where: { conversationId: req.params.conversationId },
      orderBy: { createdAt: "asc" },
      include: { sender: { select: SENDER_SELECT } },
    });
    return res.status(200).json({ success: true, messages });
  } catch (error) {
    return next(error);
  }
};

export const sendMessage = async (req, res, next) => {
  const senderId = req.user.id;

  try {
    const text = validateMessageText(req.body?.text);
    const { conversationId, recipientId } = req.body || {};
    let activeConversationId;

    if (conversationId) {
      if (!(await isConversationMember(senderId, conversationId))) {
        return res.status(404).json({ success: false, message: "Conversation not found" });
      }
      activeConversationId = conversationId;
    } else if (recipientId) {
      if (!isUuid(recipientId) || recipientId === senderId) {
        return res.status(400).json({ success: false, message: "Invalid recipient" });
      }
      const recipient = await prisma.user.findUnique({ where: { id: recipientId }, select: { id: true } });
      if (!recipient) {
        return res.status(404).json({ success: false, message: "Recipient not found" });
      }

      // Reuse an existing two-person conversation only (never a larger conversation).
      const candidates = await prisma.conversation.findMany({
        where: {
          AND: [{ participants: { some: { userId: senderId } } }, { participants: { some: { userId: recipientId } } }],
        },
        select: { id: true, _count: { select: { participants: true } } },
      });
      const existing = candidates.find((c) => c._count.participants === 2);

      if (existing) {
        activeConversationId = existing.id;
      } else {
        const created = await prisma.conversation.create({
          data: { participants: { create: [{ userId: senderId }, { userId: recipientId }] } },
        });
        activeConversationId = created.id;
      }
    } else {
      return res.status(400).json({ success: false, message: "Conversation ID or Recipient ID is required" });
    }

    // Message insert and conversation touch succeed or fail together.
    const [newMessage] = await prisma.$transaction([
      prisma.message.create({
        data: { text, senderId, conversationId: activeConversationId },
        include: { sender: { select: SENDER_SELECT } },
      }),
      prisma.conversation.update({ where: { id: activeConversationId }, data: { updatedAt: new Date() } }),
    ]);

    await broadcastToConversation(activeConversationId, {
      type: "NEW_MESSAGE",
      payload: {
        id: newMessage.id,
        conversationId: activeConversationId,
        senderId: newMessage.senderId,
        text: newMessage.text,
        createdAt: newMessage.createdAt,
        sender: newMessage.sender,
      },
    });

    triggerAIReplyIfNeeded(activeConversationId, text, senderId);

    return res.status(201).json({ success: true, message: "Message processed successfully", newMessage });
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
