// utils/callRules.js
// Pure helpers for calling: signal validation, state transitions, TURN credentials, history shaping.
import crypto from "crypto";
import { ValidationError } from "./validate.js";

export const RING_TIMEOUT_MS = 45_000;
export const DISCONNECT_GRACE_MS = 15_000;

/** Legal status changes. Anything else is ignored. */
const TRANSITIONS = {
  RINGING: ["ACTIVE", "REJECTED", "CANCELLED", "MISSED", "FAILED"],
  ACTIVE: ["ENDED", "FAILED"],
};
export const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);

export const validateCallType = (value) => {
  if (value === "audio" || value === "AUDIO") return "AUDIO";
  if (value === "video" || value === "VIDEO") return "VIDEO";
  throw new ValidationError("callType must be 'audio' or 'video'");
};

const MAX_SDP = 20_000;
const MAX_CANDIDATE = 2_000;

/**
 * Accepts only the three WebRTC signal shapes, with size limits, and returns a clean copy.
 * Anything else a client sends is dropped so the server never relays arbitrary data.
 */
export const validateSignal = (signal) => {
  if (!signal || typeof signal !== "object") throw new ValidationError("Invalid signal");
  if (signal.type === "offer" || signal.type === "answer") {
    if (typeof signal.sdp !== "string" || signal.sdp.length === 0 || signal.sdp.length > MAX_SDP) throw new ValidationError("Invalid SDP");
    return { type: signal.type, sdp: signal.sdp };
  }
  if (signal.type === "candidate") {
    const c = signal.candidate;
    if (c === null) return { type: "candidate", candidate: null }; // end-of-candidates marker
    if (!c || typeof c.candidate !== "string" || c.candidate.length > MAX_CANDIDATE) throw new ValidationError("Invalid ICE candidate");
    return {
      type: "candidate",
      candidate: {
        candidate: c.candidate,
        sdpMid: typeof c.sdpMid === "string" ? c.sdpMid.slice(0, 20) : null,
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
      },
    };
  }
  throw new ValidationError("Unknown signal type");
};

/**
 * Short-lived TURN credentials for coturn's `use-auth-secret` (TURN REST API).
 * username = "<expiry unix seconds>:<userId>", credential = base64(HMAC-SHA1(secret, username)).
 */
export const turnCredentials = ({ secret, userId, ttlSeconds = 3600, now = Date.now() }) => {
  const expiry = Math.floor(now / 1000) + ttlSeconds;
  const username = `${expiry}:${userId}`;
  const credential = crypto.createHmac("sha1", secret).update(username).digest("base64");
  return { username, credential, expiresAt: expiry * 1000 };
};

const splitUrls = (value) => (value || "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * ICE server list for one user. STUN is always included; TURN only when both URLs and the secret are set.
 * The TURN secret itself never leaves the server.
 */
export const buildIceServers = ({ stunUrls, turnUrls, turnSecret, userId, now }) => {
  const stun = splitUrls(stunUrls);
  const turn = splitUrls(turnUrls);
  const servers = [{ urls: stun.length ? stun : ["stun:stun.l.google.com:19302"] }];
  const turnConfigured = turn.length > 0 && Boolean(turnSecret);
  if (turnConfigured) {
    const { username, credential, expiresAt } = turnCredentials({ secret: turnSecret, userId, now });
    servers.push({ urls: turn, username, credential });
    return { iceServers: servers, turnConfigured, expiresAt };
  }
  return { iceServers: servers, turnConfigured };
};

export const durationSeconds = (answeredAt, endedAt) =>
  answeredAt && endedAt ? Math.max(0, Math.round((new Date(endedAt) - new Date(answeredAt)) / 1000)) : 0;

export const shapeCallForUser = (call, userId) => {
  const outgoing = call.callerId === userId;
  return {
    id: call.id,
    conversationId: call.conversationId,
    type: call.type.toLowerCase(),
    status: call.status,
    direction: outgoing ? "outgoing" : "incoming",
    peer: outgoing ? call.callee : call.caller,
    createdAt: call.createdAt,
    durationSeconds: durationSeconds(call.answeredAt, call.endedAt),
  };
};
