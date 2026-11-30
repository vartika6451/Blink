// utils/privacy.js
// Pure rules for the privacy settings.
import { ValidationError } from "./validate.js";

export const PRIVACY_KEYS = Object.freeze(["readReceipts", "showOnline", "searchable"]);

export const DEFAULT_PRIVACY = Object.freeze({ readReceipts: true, showOnline: true, searchable: true });

/** Full settings object for a user, filling in defaults for anything missing. */
export const resolvePrivacy = (row) => Object.fromEntries(PRIVACY_KEYS.map((k) => [k, row?.[k] ?? DEFAULT_PRIVACY[k]]));

export const validatePrivacyUpdate = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError("settings must be an object");
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!PRIVACY_KEYS.includes(key)) throw new ValidationError(`Unknown setting: ${key}`);
    if (typeof value !== "boolean") throw new ValidationError(`${key} must be true or false`);
    out[key] = value;
  }
  if (Object.keys(out).length === 0) throw new ValidationError("Nothing to update");
  return out;
};

/** Read receipts work both ways: you only see someone's read time if you also share yours. */
export const canSeeReadTime = (viewerPrivacy, ownerPrivacy) => viewerPrivacy.readReceipts && ownerPrivacy.readReceipts;

export const presenceFor = (isOnline, ownerPrivacy) => (isOnline && ownerPrivacy.showOnline ? "online" : "offline");
