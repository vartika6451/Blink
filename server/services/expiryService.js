// services/expiryService.js
// Permanently deletes messages whose timer ran out, together with their files.
import { prisma } from "../config/prisma.js";
import { getStorage } from "./storage.js";
import { broadcastToConversation } from "./realtime.js";
import { computeExpiry } from "../utils/disappearing.js";

/** Expiry time for a new message in this conversation, or null when its timer is off. */
export const expiryFor = async (conversationId, now = new Date(), client = prisma) => {
  const conversation = await client.conversation.findUnique({ where: { id: conversationId }, select: { disappearAfterSeconds: true } });
  return computeExpiry(conversation?.disappearAfterSeconds, now);
};

/** @returns {Promise<number>} how many messages were deleted */
export const sweepExpired = async (now = new Date()) => {
  const rows = await prisma.message.findMany({ where: { expiresAt: { lte: now } }, select: { id: true, conversationId: true }, take: 200 });
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r.id);

  const files = await prisma.attachment.findMany({ where: { messageId: { in: ids } }, select: { storageKey: true } });
  // Cascades remove reactions, pins, stars and attachment rows with the message.
  await prisma.message.deleteMany({ where: { id: { in: ids } } });

  const storage = getStorage();
  await Promise.all(files.map((f) => storage.delete(f.storageKey).catch((err) => console.error("[EXPIRY] file delete failed:", err.message))));

  const byConversation = new Map();
  for (const r of rows) byConversation.set(r.conversationId, [...(byConversation.get(r.conversationId) || []), r.id]);
  for (const [conversationId, messageIds] of byConversation) {
    await broadcastToConversation(conversationId, { type: "MESSAGES_EXPIRED", payload: { conversationId, messageIds } }).catch(() => {});
  }
  return rows.length;
};
