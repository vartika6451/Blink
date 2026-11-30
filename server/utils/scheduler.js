import { prisma } from "../config/prisma.js";
import { sendMessageToUser } from "../socket/socketHandler.js";
import { getConversationMemberIds } from "../services/access.js";
import { serializeMessage } from "./messageFormat.js";
import { notify } from "../services/notificationService.js";
import { cleanupOrphans } from "../services/attachmentService.js";
import { expiryFor, sweepExpired } from "../services/expiryService.js";
import { sweepExpiredStories } from "../services/storyService.js";

// Interim DB-polling scheduler. Each item is claimed inside a transaction with a conditional
// UPDATE, so two instances (or two overlapping ticks) can never deliver the same item twice.
// BullMQ + Redis replaces polling in Stage 7b.

const TICK_MS = 10_000;
const BATCH_SIZE = 50;
const SENDER_SELECT = { id: true, name: true, username: true };

const toPayload = (message) => ({ type: "NEW_MESSAGE", payload: serializeMessage(message) });

const deliverScheduledMessages = async (now) => {
  const due = await prisma.scheduledMessage.findMany({
    where: { scheduledAt: { lte: now }, isSent: false },
    orderBy: { scheduledAt: "asc" },
    take: BATCH_SIZE,
    select: { id: true },
  });

  for (const { id } of due) {
    try {
      const message = await prisma.$transaction(async (tx) => {
        // Only one worker can flip isSent from false to true.
        const claim = await tx.scheduledMessage.updateMany({ where: { id, isSent: false }, data: { isSent: true } });
        if (claim.count === 0) return null;

        const sm = await tx.scheduledMessage.findUnique({ where: { id } });
        const created = await tx.message.create({
          data: { text: sm.text, senderId: sm.senderId, conversationId: sm.conversationId, expiresAt: await expiryFor(sm.conversationId, new Date(), tx) },
          include: { sender: { select: SENDER_SELECT } },
        });
        await tx.conversation.update({ where: { id: sm.conversationId }, data: { updatedAt: new Date() } });
        return created;
      });

      if (message) {
        const memberIds = await getConversationMemberIds(message.conversationId);
        memberIds.forEach((uid) => sendMessageToUser(uid, toPayload(message)));
        // Tell the author their scheduled message went out (the text is not included).
        await notify(message.senderId, "SCHEDULED_MESSAGE_SENT", {
          title: "Your scheduled message was sent",
          data: { conversationId: message.conversationId },
        });
      }
    } catch (err) {
      // The transaction rolled back, so the item stays pending and is retried on the next tick.
      console.error("[SCHEDULER] message delivery failed:", err.message);
    }
  }
};

const startScheduledCalls = async (now) => {
  const due = await prisma.scheduledCall.findMany({
    where: { scheduledAt: { lte: now }, status: "SCHEDULED" },
    orderBy: { scheduledAt: "asc" },
    take: BATCH_SIZE,
    select: { id: true },
  });

  for (const { id } of due) {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const claim = await tx.scheduledCall.updateMany({ where: { id, status: "SCHEDULED" }, data: { status: "STARTED" } });
        if (claim.count === 0) return null;

        const sc = await tx.scheduledCall.findUnique({ where: { id }, include: { host: { select: SENDER_SELECT } } });
        const message = await tx.message.create({
          data: {
            text: `📞 Reminder: "${sc.title}" (${sc.callType}) is scheduled to start now.`,
            senderId: sc.hostId,
            conversationId: sc.conversationId,
          },
          include: { sender: { select: SENDER_SELECT } },
        });
        await tx.conversation.update({ where: { id: sc.conversationId }, data: { updatedAt: new Date() } });
        return { sc, message };
      });

      if (result) {
        const { sc, message } = result;
        const memberIds = await getConversationMemberIds(sc.conversationId);
        memberIds.forEach((uid) => {
          sendMessageToUser(uid, toPayload(message));
          notify(uid, "CALL_REMINDER", {
            title: `"${sc.title}" is due now`,
            body: `Scheduled ${sc.callType} call`,
            data: { conversationId: sc.conversationId },
          });
          if (uid !== sc.hostId) {
            sendMessageToUser(uid, {
              type: "CALL_STARTED",
              payload: {
                id: sc.id,
                title: sc.title,
                callType: sc.callType,
                conversationId: sc.conversationId,
                hostName: sc.host.name,
              },
            });
          }
        });
      }
    } catch (err) {
      console.error("[SCHEDULER] call activation failed:", err.message);
    }
  }
};

/** @returns {() => void} stop function */
export const initScheduler = () => {
  let running = false;
  let ticks = 0;

  const tick = async () => {
    if (running) return; // never overlap ticks
    running = true;
    try {
      const now = new Date();
      await sweepExpired(now);
      await sweepExpiredStories(now);
      await deliverScheduledMessages(now);
      await startScheduledCalls(now);
      ticks += 1;
      if (ticks % 360 === 1) await cleanupOrphans(now); // roughly hourly: remove uploads that were never sent
    } catch (err) {
      console.error("[SCHEDULER] tick error:", err.message);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, TICK_MS);
  console.log(`[SCHEDULER] polling every ${TICK_MS / 1000}s`);
  return () => clearInterval(timer);
};
