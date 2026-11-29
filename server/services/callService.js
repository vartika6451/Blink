// services/callService.js
// One-to-one call signalling. The server never sees media: it authorizes who may call whom,
// tracks call state, and relays SDP/ICE messages between the two participants.
// Live state is in memory (single instance). Call history is persisted. For several backend
// instances this state must move to Redis (Stage 8).
import { prisma } from "../config/prisma.js";
import { clients, sendMessageToUser } from "../socket/registry.js";
import { isConversationMember } from "./access.js";
import { assertDirectMessagingAllowed } from "./friendService.js";
import { notify } from "./notificationService.js";
import { isBotUser } from "../utils/bots.js";
import { HttpError, isUuid } from "../utils/validate.js";
import { clampLimit, decodeCursor, encodeCursor } from "../utils/messageFormat.js";
import {
  RING_TIMEOUT_MS,
  DISCONNECT_GRACE_MS,
  canTransition,
  validateCallType,
  validateSignal,
  buildIceServers,
  shapeCallForUser,
} from "../utils/callRules.js";

const USER_SELECT = { id: true, name: true, username: true, profileImage: true };

const live = new Map(); // callId -> state
const userCall = new Map(); // userId -> callId
const invitesByUser = new Map(); // userId -> timestamps (rate limit)

const INVITES_PER_MINUTE = 10;

const send = (userId, type, payload) => sendMessageToUser(userId, { type, payload });
const otherOf = (call, userId) => (call.callerId === userId ? call.calleeId : call.callerId);

const allowInvite = (userId) => {
  const now = Date.now();
  const recent = (invitesByUser.get(userId) || []).filter((t) => now - t < 60_000);
  if (recent.length >= INVITES_PER_MINUTE) return false;
  recent.push(now);
  invitesByUser.set(userId, recent);
  return true;
};

const forget = (call) => {
  clearTimeout(call.ringTimer);
  clearTimeout(call.graceTimers?.[call.callerId]);
  clearTimeout(call.graceTimers?.[call.calleeId]);
  live.delete(call.id);
  if (userCall.get(call.callerId) === call.id) userCall.delete(call.callerId);
  if (userCall.get(call.calleeId) === call.id) userCall.delete(call.calleeId);
};

/** Moves a live call to a final status. Returns false if the transition is not allowed (already finished). */
const finish = async (call, status) => {
  if (!canTransition(call.status, status)) return false;
  const previous = call.status;
  call.status = status;
  forget(call);
  try {
    await prisma.call.updateMany({
      where: { id: call.id, status: previous },
      data: { status, endedAt: new Date() },
    });
  } catch (err) {
    console.error("[CALL] failed to persist end state:", err.message);
  }
  return true;
};

const missedCallNotification = (call, callerName) =>
  notify(call.calleeId, "MISSED_CALL", {
    title: `Missed ${call.type === "VIDEO" ? "video" : "voice"} call from ${callerName}`,
    data: { conversationId: call.conversationId },
  });

const callerName = async (userId) => (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name || "Someone";

const ringTimeout = async (callId) => {
  const call = live.get(callId);
  if (!call || call.status !== "RINGING") return;
  if (await finish(call, "MISSED")) {
    send(call.callerId, "CALL_ENDED", { callId, reason: "NO_ANSWER" });
    send(call.calleeId, "CALL_ENDED", { callId, reason: "MISSED" });
    await missedCallNotification(call, await callerName(call.callerId));
  }
};

export const invite = async (callerId, { conversationId, callType }) => {
  const type = validateCallType(callType);
  if (!allowInvite(callerId)) throw new HttpError(429, "You are starting calls too quickly");
  if (userCall.has(callerId)) throw new HttpError(409, "You are already in a call");
  if (!(await isConversationMember(callerId, conversationId))) throw new HttpError(404, "Conversation not found");

  const members = await prisma.conversationParticipant.findMany({
    where: { conversationId },
    include: { user: { select: { ...USER_SELECT, email: true } }, conversation: { select: { type: true } } },
  });
  if (members.length !== 2 || members[0].conversation.type !== "DIRECT") {
    throw new HttpError(400, "Calls are only available in one-to-one chats");
  }
  const callee = members.find((m) => m.userId !== callerId).user;
  const caller = members.find((m) => m.userId === callerId).user;
  if (isBotUser(callee)) throw new HttpError(400, "Assistants can't take calls");
  await assertDirectMessagingAllowed(callerId, conversationId);

  if (userCall.has(callee.id)) throw new HttpError(409, `${callee.name} is on another call`);

  if (!clients.has(callee.id)) {
    // Nobody to ring. Keep a history entry and tell the callee they missed it.
    const row = await prisma.call.create({
      data: { conversationId, callerId, calleeId: callee.id, type, status: "MISSED", endedAt: new Date() },
    });
    await notify(callee.id, "MISSED_CALL", {
      title: `Missed ${type === "VIDEO" ? "video" : "voice"} call from ${caller.name}`,
      data: { conversationId: row.conversationId },
    });
    throw new HttpError(409, `${callee.name} is offline right now`);
  }

  const row = await prisma.call.create({ data: { conversationId, callerId, calleeId: callee.id, type } });
  const call = {
    id: row.id,
    conversationId,
    callerId,
    calleeId: callee.id,
    type,
    status: "RINGING",
    graceTimers: {},
    ringTimer: setTimeout(() => ringTimeout(row.id), RING_TIMEOUT_MS),
  };
  call.ringTimer.unref?.();
  live.set(call.id, call);
  userCall.set(callerId, call.id);
  userCall.set(callee.id, call.id);

  send(callee.id, "CALL_INCOMING", { callId: call.id, conversationId, callType: type.toLowerCase(), from: caller });
  send(callerId, "CALL_RINGING", { callId: call.id, conversationId, callType: type.toLowerCase(), to: callee });
};

const requireLive = (userId, callId, { as } = {}) => {
  const call = isUuid(callId) ? live.get(callId) : null;
  const isParticipant = call && (call.callerId === userId || call.calleeId === userId);
  const roleOk = !as || (as === "caller" ? call?.callerId === userId : call?.calleeId === userId);
  if (!call || !isParticipant || !roleOk) throw new HttpError(404, "Call not found");
  return call;
};

export const accept = async (userId, callId) => {
  const call = requireLive(userId, callId, { as: "callee" });
  if (call.status !== "RINGING") throw new HttpError(409, "This call is no longer ringing");
  clearTimeout(call.ringTimer);
  call.status = "ACTIVE";
  await prisma.call.updateMany({ where: { id: callId, status: "RINGING" }, data: { status: "ACTIVE", answeredAt: new Date() } });
  send(call.callerId, "CALL_ACCEPTED", { callId });
  send(call.calleeId, "CALL_HANDLED", { callId }); // other tabs of the callee stop ringing
};

export const reject = async (userId, callId) => {
  const call = requireLive(userId, callId, { as: "callee" });
  if (await finish(call, "REJECTED")) {
    send(call.callerId, "CALL_ENDED", { callId, reason: "REJECTED" });
    send(call.calleeId, "CALL_HANDLED", { callId });
  }
};

export const cancel = async (userId, callId) => {
  const call = requireLive(userId, callId, { as: "caller" });
  if (await finish(call, "CANCELLED")) {
    send(call.calleeId, "CALL_ENDED", { callId, reason: "CANCELLED" });
    await missedCallNotification(call, await callerName(call.callerId));
  }
};

/** Ends a call from either side, whatever its state. */
export const end = async (userId, callId) => {
  const call = requireLive(userId, callId);
  if (call.status === "RINGING") {
    return call.callerId === userId ? cancel(userId, callId) : reject(userId, callId);
  }
  if (await finish(call, "ENDED")) send(otherOf(call, userId), "CALL_ENDED", { callId, reason: "HANGUP" });
  return undefined;
};

export const relaySignal = (userId, callId, signal) => {
  const call = requireLive(userId, callId);
  if (call.status !== "ACTIVE") throw new HttpError(409, "The call is not connected yet");
  send(otherOf(call, userId), "CALL_SIGNAL", { callId, signal: validateSignal(signal) });
};

/** Called when a user's last socket closes. The call survives a short network drop. */
export const handleDisconnect = (userId) => {
  const callId = userCall.get(userId);
  const call = callId && live.get(callId);
  if (!call || clients.has(userId)) return;
  clearTimeout(call.graceTimers[userId]);
  call.graceTimers[userId] = setTimeout(async () => {
    if (clients.has(userId) || !live.has(call.id)) return;
    if (call.status === "ACTIVE") {
      if (await finish(call, "ENDED")) send(otherOf(call, userId), "CALL_ENDED", { callId: call.id, reason: "PEER_DISCONNECTED" });
    } else if (call.status === "RINGING" && call.callerId === userId) {
      if (await finish(call, "CANCELLED")) {
        send(call.calleeId, "CALL_ENDED", { callId: call.id, reason: "CANCELLED" });
        await missedCallNotification(call, await callerName(call.callerId));
      }
    }
  }, DISCONNECT_GRACE_MS);
  call.graceTimers[userId].unref?.();
};

/** Called on every new socket: cancels a pending disconnect and re-rings a callee who reloaded. */
export const handleConnect = async (userId) => {
  const callId = userCall.get(userId);
  const call = callId && live.get(callId);
  if (!call) return;
  clearTimeout(call.graceTimers[userId]);
  if (call.status === "RINGING" && call.calleeId === userId) {
    const from = await prisma.user.findUnique({ where: { id: call.callerId }, select: USER_SELECT });
    send(userId, "CALL_INCOMING", { callId: call.id, conversationId: call.conversationId, callType: call.type.toLowerCase(), from });
  }
};

export const getIceServers = (userId) =>
  buildIceServers({
    stunUrls: process.env.STUN_URLS,
    turnUrls: process.env.TURN_URLS,
    turnSecret: process.env.TURN_SECRET,
    userId,
  });

export const listHistory = async (userId, { cursor, limit } = {}) => {
  const take = clampLimit(limit);
  const after = decodeCursor(cursor);
  const rows = await prisma.call.findMany({
    where: {
      OR: [{ callerId: userId }, { calleeId: userId }],
      ...(after ? { AND: [{ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    include: { caller: { select: USER_SELECT }, callee: { select: USER_SELECT } },
  });
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return { calls: page.map((c) => shapeCallForUser(c, userId)), nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null };
};

// Test helpers
export const __resetForTests = () => {
  for (const call of live.values()) forget(call);
  live.clear();
  userCall.clear();
  invitesByUser.clear();
};
