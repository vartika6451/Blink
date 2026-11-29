// config/env.js
// Loads and validates environment variables once at boot. Fails closed:
// the server refuses to start with a missing or weak secret.
import dotenv from "dotenv";

dotenv.config();

const PLACEHOLDER_SECRETS = new Set([
  "your_super_secret_jwt_key_here",
  "changeme",
  "secret",
  "jwt_secret",
]);

const isProduction = process.env.NODE_ENV === "production";

const parseList = (value) =>
  (value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const errors = [];

const sameSite = (process.env.COOKIE_SAMESITE || (isProduction ? "none" : "lax")).toLowerCase();
if (!["lax", "strict", "none"].includes(sameSite)) errors.push("COOKIE_SAMESITE must be lax, strict or none.");
const refreshTtlDays = Number(process.env.REFRESH_TOKEN_DAYS || 30);
if (!Number.isFinite(refreshTtlDays) || refreshTtlDays < 1 || refreshTtlDays > 365) errors.push("REFRESH_TOKEN_DAYS must be between 1 and 365.");

const jwtSecret = process.env.JWT_SECRET || "";
if (jwtSecret.length < 32 || PLACEHOLDER_SECRETS.has(jwtSecret.toLowerCase())) {
  errors.push("JWT_SECRET must be set to a random string of at least 32 characters (e.g. `openssl rand -hex 32`).");
}

if (!process.env.DATABASE_URL) {
  errors.push("DATABASE_URL must be set to a PostgreSQL connection string.");
}

const allowedOrigins = parseList(process.env.CORS_ORIGINS || process.env.CLIENT_URL);
if (isProduction && allowedOrigins.length === 0) {
  errors.push("CORS_ORIGINS must list the allowed frontend origins in production (comma separated).");
}
if (allowedOrigins.includes("*")) {
  errors.push("CORS_ORIGINS must not contain '*'. List explicit origins.");
}

if (errors.length > 0) {
  console.error("Invalid server configuration:\n - " + errors.join("\n - "));
  process.exit(1);
}

export const env = Object.freeze({
  isProduction,
  port: Number(process.env.PORT) || 5001,
  jwtSecret,
  // Access tokens are short-lived; the refresh token (httpOnly cookie) keeps the session alive.
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "15m",
  refreshTtlDays,
  cookieSameSite: sameSite,
  // "None" cookies must be Secure; production is always Secure.
  cookieSecure: isProduction || sameSite === "none",
  cookieDomain: process.env.COOKIE_DOMAIN || "",
  // Development default allows the Next.js dev server only.
  allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : ["http://localhost:3000"],
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
});
