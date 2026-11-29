// utils/groupRules.js
// Pure permission rules for group management.
import { ValidationError } from "./validate.js";

export const MAX_GROUP_MEMBERS = 50;
export const MIN_GROUP_MEMBERS = 3; // creator plus at least two others; a two-person chat is a direct conversation

const RANK = { MEMBER: 0, ADMIN: 1, OWNER: 2 };

export const isManager = (role) => role === "OWNER" || role === "ADMIN";

/** Owners can remove anyone; admins can remove members only; members cannot remove. The owner can never be removed. */
export const canRemove = (actorRole, targetRole) => {
  if (targetRole === "OWNER") return false;
  if (actorRole === "OWNER") return true;
  if (actorRole === "ADMIN") return targetRole === "MEMBER";
  return false;
};

export const canEditGroup = (role) => isManager(role);
export const canAddMembers = (role) => isManager(role);
export const canChangeRoles = (role) => role === "OWNER";

/** Who inherits ownership when the owner leaves: earliest admin, else earliest member. */
export const pickSuccessor = (members, leavingUserId) => {
  const rest = members
    .filter((m) => m.userId !== leavingUserId)
    .sort((a, b) => RANK[b.role] - RANK[a.role] || new Date(a.joinedAt) - new Date(b.joinedAt));
  return rest[0] || null;
};

export const validateGroupTitle = (value) => {
  if (typeof value !== "string") throw new ValidationError("Group name is required");
  const v = value.replace(/\s+/g, " ").trim();
  if (v.length < 1 || v.length > 60) throw new ValidationError("Group name must be 1 to 60 characters");
  return v;
};

export const validateGroupDescription = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 300) throw new ValidationError("Description must be at most 300 characters");
  return value.trim() || null;
};

export const validateRole = (value) => {
  if (value !== "ADMIN" && value !== "MEMBER") throw new ValidationError("role must be ADMIN or MEMBER");
  return value;
};

export const uniqueIds = (ids, field = "userIds") => {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_GROUP_MEMBERS) {
    throw new ValidationError(`${field} must be a non-empty list of at most ${MAX_GROUP_MEMBERS} ids`);
  }
  return [...new Set(ids)];
};
