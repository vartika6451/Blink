// utils/disappearing.js
import { ValidationError } from "./validate.js";

/** The only timers offered: 1 hour, 1 day, 7 days. null turns the timer off. */
export const ALLOWED_TTL_SECONDS = Object.freeze([3600, 86400, 604800]);

export const validateTtl = (value) => {
  if (value === null) return null;
  if (!ALLOWED_TTL_SECONDS.includes(value)) throw new ValidationError("Choose off, 1 hour, 1 day or 7 days");
  return value;
};

export const computeExpiry = (ttlSeconds, now = new Date()) => (ttlSeconds ? new Date(now.getTime() + ttlSeconds * 1000) : null);

/** Prisma filter for "not expired yet", used by read paths so expired messages vanish even if the sweep is late. */
export const notExpired = (now = new Date()) => ({ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
