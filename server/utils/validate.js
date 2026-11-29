// utils/validate.js
// Small input validators used until Zod can be installed (Stage 3). Each returns
// the cleaned value or throws ValidationError, which the error handler maps to HTTP 400.

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.status = 400;
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

// Accepts the UUIDs Prisma generates. Rejects anything else before it reaches a query.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value) => typeof value === "string" && UUID_RE.test(value);

export const MAX_MESSAGE_LENGTH = 4000;

export const requireString = (value, field, { min = 1, max = 255, trim = true } = {}) => {
  if (typeof value !== "string") throw new ValidationError(`${field} is required`);
  const v = trim ? value.trim() : value;
  if (v.length < min) throw new ValidationError(`${field} must be at least ${min} characters`);
  if (v.length > max) throw new ValidationError(`${field} must be at most ${max} characters`);
  return v;
};

export const optionalString = (value, field, opts = {}) => {
  if (value === undefined || value === null) return undefined;
  return requireString(value, field, { min: 0, ...opts });
};

export const validateEmail = (value) => {
  const v = requireString(value, "Email", { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new ValidationError("Email is invalid");
  return v;
};

export const validateUsername = (value) => {
  const v = requireString(value, "Username", { min: 3, max: 30 }).toLowerCase();
  if (!/^[a-z0-9_]+$/.test(v)) {
    throw new ValidationError("Username may only contain letters, numbers and underscores");
  }
  return v;
};

export const validatePassword = (value) => {
  const v = requireString(value, "Password", { min: 8, max: 128, trim: false });
  if (!/[A-Za-z]/.test(v) || !/[0-9]/.test(v)) {
    throw new ValidationError("Password must contain at least one letter and one number");
  }
  return v;
};

export const validateMessageText = (value) =>
  requireString(value, "Message text", { min: 1, max: MAX_MESSAGE_LENGTH });

export const validateDate = (value, field = "Date") => {
  const d = new Date(value);
  if (typeof value !== "string" || Number.isNaN(d.getTime())) throw new ValidationError(`${field} is invalid`);
  return d;
};

/**
 * Profile images must be https URLs or small data:image URLs of safe raster types.
 * SVG is rejected because it can carry script.
 */
export const validateProfileImage = (value) => {
  if (value === "" || value === null) return "";
  const v = requireString(value, "Profile image", { max: 1_500_000, trim: false });
  if (/^https:\/\/[^\s]+$/i.test(v) && v.length <= 2048) return v;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
  throw new ValidationError("Profile image must be an https URL or a PNG, JPEG, WebP or GIF image");
};
