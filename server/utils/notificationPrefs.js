// utils/notificationPrefs.js
// Pure helpers for notification types and per-user preferences.
import { ValidationError } from "./validate.js";

export const NOTIFICATION_TYPES = Object.freeze([
  "FRIEND_REQUEST",
  "FRIEND_REQUEST_ACCEPTED",
  "SCHEDULED_MESSAGE_SENT",
  "CALL_REMINDER",
  "GROUP_ADDED",
  "MISSED_CALL",
]);

export const isTypeEnabled = (prefs, type) => !prefs || prefs[type] !== false;

/**
 * Accepts { TYPE: boolean } for known types only. Unknown keys and non-boolean values are rejected
 * so the stored JSON can never contain arbitrary client data.
 */
export const validatePrefs = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError("preferences must be an object");
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!NOTIFICATION_TYPES.includes(key)) throw new ValidationError(`Unknown notification type: ${key}`);
    if (typeof value !== "boolean") throw new ValidationError(`${key} must be true or false`);
    out[key] = value;
  }
  return out;
};

/** Full map for display: every known type, defaulting to enabled. */
export const resolvePrefs = (stored) =>
  Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, isTypeEnabled(stored, t)]));
