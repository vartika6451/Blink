// services/access.js
// Central authorization helpers. Every REST handler and socket event that touches
// a conversation must go through these.
import { prisma } from "../config/prisma.js";

import { isUuid } from "../utils/validate.js";

export { isUuid };

/** True when the user is a participant of the conversation. */
export const isConversationMember = async (userId, conversationId) => {
  if (!isUuid(userId) || !isUuid(conversationId)) return false;
  const row = await prisma.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId, conversationId } },
    select: { id: true },
  });
  return Boolean(row);
};

/** Returns the userIds of everyone in a conversation. */
export const getConversationMemberIds = async (conversationId) => {
  const rows = await prisma.conversationParticipant.findMany({
    where: { conversationId },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
};

/**
 * Express guard. Responds 404 (not 403) for non-members so conversation IDs
 * cannot be probed. Reads the conversation id from req.params or req.body.
 */
export const requireMembership = (source = "params", key = "conversationId") => async (req, res, next) => {
  try {
    const conversationId = req[source]?.[key];
    if (!(await isConversationMember(req.user.id, conversationId))) {
      return res.status(404).json({ success: false, message: "Conversation not found" });
    }
    return next();
  } catch (err) {
    return next(err);
  }
};
