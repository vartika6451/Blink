// utils/messageFormat.js
// Pure helpers for message payloads and pagination. No database access, fully unit-tested.
import { ValidationError } from "./validate.js";

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

/** Client-generated idempotency key: 8 to 64 URL-safe characters. */
export const validateClientId = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(value)) {
    throw new ValidationError("clientId must be 8-64 URL-safe characters");
  }
  return value;
};

const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3|[#*0-9]\ufe0f?\u20e3)+$/u;

/** Accepts emoji sequences only, max 16 UTF-16 code units. Rejects plain text and markup. */
export const validateEmoji = (value) => {
  if (typeof value !== "string" || value.length === 0 || value.length > 16 || !EMOJI_RE.test(value)) {
    throw new ValidationError("emoji must be a single emoji");
  }
  return value;
};

export const clampLimit = (raw) => {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(n, MAX_PAGE_SIZE);
};

/** Cursor = base64url("<ISO createdAt>|<id>"). Opaque to clients. */
export const encodeCursor = (message) =>
  Buffer.from(`${new Date(message.createdAt).toISOString()}|${message.id}`).toString("base64url");

export const decodeCursor = (cursor) => {
  if (cursor === undefined || cursor === null || cursor === "") return null;
  if (typeof cursor !== "string" || cursor.length > 200) throw new ValidationError("Invalid cursor");
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(iso);
  if (!id || Number.isNaN(createdAt.getTime())) throw new ValidationError("Invalid cursor");
  return { createdAt, id };
};

/** Groups reaction rows into [{ emoji, userIds }] in first-seen order. */
export const groupReactions = (rows = []) => {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.emoji)) map.set(r.emoji, []);
    map.get(r.emoji).push(r.userId);
  }
  return [...map.entries()].map(([emoji, userIds]) => ({ emoji, userIds }));
};

/** Shape sent to clients over REST and WebSocket. Deleted messages never expose their text. */
export const serializeMessage = (m) => {
  const deleted = Boolean(m.deletedAt);
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    text: deleted ? "" : m.text,
    createdAt: m.createdAt,
    editedAt: m.editedAt || null,
    deleted,
    clientId: m.clientId || null,
    sender: m.sender,
    replyTo: m.replyTo
      ? {
          id: m.replyTo.id,
          senderId: m.replyTo.senderId,
          senderName: m.replyTo.sender?.name,
          text: m.replyTo.deletedAt ? "" : String(m.replyTo.text).slice(0, 200),
          deleted: Boolean(m.replyTo.deletedAt),
        }
      : null,
    reactions: groupReactions(m.reactions),
  };
};
