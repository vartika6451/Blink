// utils/sessionTokens.js
// Pure helpers for refresh tokens and the cookie that carries them.
import crypto from "crypto";

export const REFRESH_COOKIE = "blink_rt";
/** A rotated token presented again within this window is treated as a cross-tab race, not theft. */
export const ROTATION_GRACE_MS = 10_000;

/** 256 bits of randomness, URL-safe. */
export const generateRefreshToken = () => crypto.randomBytes(32).toString("base64url");

/** Refresh tokens are random, so a fast hash is enough; only the hash is stored. */
export const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

export const parseCookies = (header) => {
  const out = {};
  if (typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name || name in out) continue;
    try {
      out[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      /* ignore malformed values */
    }
  }
  return out;
};

/**
 * @param {{maxAgeSeconds?: number, secure: boolean, sameSite: "lax"|"strict"|"none", path: string, domain?: string}} opts
 * `maxAgeSeconds: 0` clears the cookie.
 */
export const buildCookie = (name, value, { maxAgeSeconds, secure, sameSite, path, domain }) => {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, "HttpOnly", `SameSite=${sameSite[0].toUpperCase()}${sameSite.slice(1)}`];
  if (maxAgeSeconds !== undefined) {
    parts.push(`Max-Age=${maxAgeSeconds}`);
    if (maxAgeSeconds === 0) parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  }
  if (secure) parts.push("Secure");
  if (domain) parts.push(`Domain=${domain}`);
  return parts.join("; ");
};

/** Short, display-safe device label from a User-Agent string. Never trusted for any decision. */
export const describeDevice = (userAgent) => {
  const ua = String(userAgent || "");
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown OS";
  return `${browser} on ${os}`;
};
