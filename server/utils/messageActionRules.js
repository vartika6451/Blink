// utils/messageActionRules.js
import { ValidationError } from "./validate.js";

export const MAX_PINS_PER_CONVERSATION = 5;
export const MAX_FORWARD_TARGETS = 5;

/** Direct chats: either person may pin. Groups: owner and admins only. */
export const canPin = (conversationType, role) => conversationType !== "GROUP" || role === "OWNER" || role === "ADMIN";

export const validateForwardTargets = (value) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FORWARD_TARGETS || !value.every((v) => typeof v === "string")) {
    throw new ValidationError(`Choose between 1 and ${MAX_FORWARD_TARGETS} conversations to forward to`);
  }
  return [...new Set(value)];
};
