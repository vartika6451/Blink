// controllers/authController.js
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { isBotUser } from "../utils/bots.js";
import { createSession, rotateSession, revokeByRefreshToken, revokeAllSessions, revokeSession, listSessions } from "../services/sessionService.js";
import { REFRESH_COOKIE, parseCookies, buildCookie } from "../utils/sessionTokens.js";
import { HttpError, isUuid } from "../utils/validate.js";
import {
  requireString,
  validateEmail,
  validateUsername,
  validatePassword,
} from "../utils/validate.js";

const BCRYPT_COST = 12;
// Compared against when the email is unknown so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync("blink-dummy-password", BCRYPT_COST);

const generateToken = (id, sessionId) =>
  jwt.sign({ id, sid: sessionId }, env.jwtSecret, { expiresIn: env.jwtExpiresIn, algorithm: "HS256" });

const cookieOptions = (maxAgeSeconds) => ({
  maxAgeSeconds,
  secure: env.cookieSecure,
  sameSite: env.cookieSameSite,
  path: "/api/auth", // the cookie is only ever sent to the auth routes
  domain: env.cookieDomain || undefined,
});
const setRefreshCookie = (res, token) =>
  res.append("Set-Cookie", buildCookie(REFRESH_COOKIE, token, cookieOptions(env.refreshTtlDays * 24 * 60 * 60)));
const clearRefreshCookie = (res) => res.append("Set-Cookie", buildCookie(REFRESH_COOKIE, "", cookieOptions(0)));
const requestMeta = (req) => ({ ip: req.ip, userAgent: req.headers["user-agent"] });

/** Creates a session for the user, sets the refresh cookie, and returns the short-lived access token. */
const startSession = async (req, res, user) => {
  const { session, refreshToken } = await createSession(user.id, requestMeta(req));
  setRefreshCookie(res, refreshToken);
  return generateToken(user.id, session.id);
};

const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  username: user.username,
  email: user.email,
  bio: user.bio,
  profileImage: user.profileImage,
});

export const registerUser = async (req, res, next) => {
  try {
    const name = requireString(req.body?.name, "Name", { max: 80 });
    const username = validateUsername(req.body?.username);
    const email = validateEmail(req.body?.email);
    const password = validatePassword(req.body?.password);

    const userExists = await prisma.user.findFirst({
      where: { OR: [{ email: { equals: email, mode: "insensitive" } }, { username: { equals: username, mode: "insensitive" } }] },
      select: { id: true },
    });
    if (userExists) {
      return res.status(409).json({ success: false, message: "User with this email or username already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_COST);

    let user;
    try {
      user = await prisma.user.create({ data: { name, username, email, password: hashedPassword } });
    } catch (err) {
      // Unique-constraint race between the check above and the insert.
      if (err.code === "P2002") {
        return res.status(409).json({ success: false, message: "User with this email or username already exists" });
      }
      throw err;
    }

    return res.status(201).json({
      success: true,
      message: "Registration completed successfully",
      user: publicUser(user),
      token: await startSession(req, res, user),
    });
  } catch (error) {
    return next(error);
  }
};

export const loginUser = async (req, res, next) => {
  try {
    const email = validateEmail(req.body?.email);
    const password = requireString(req.body?.password, "Password", { max: 128, trim: false });

    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    });

    // Always run one bcrypt comparison. Bot accounts can never log in with a password.
    const hash = user && !isBotUser(user) ? user.password : DUMMY_HASH;
    const isMatch = await bcrypt.compare(password, hash);

    if (!user || isBotUser(user) || !isMatch) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    return res.status(200).json({
      success: true,
      message: "Login successful",
      user: publicUser(user),
      token: await startSession(req, res, user),
    });
  } catch (error) {
    return next(error);
  }
};

export const refreshSession = async (req, res, next) => {
  try {
    const token = parseCookies(req.headers.cookie)[REFRESH_COOKIE];
    const { sessionId, userId, refreshToken } = await rotateSession(token, requestMeta(req));
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || isBotUser(user)) throw new HttpError(401, "Session expired. Please sign in again.");
    setRefreshCookie(res, refreshToken);
    return res.status(200).json({ success: true, user: publicUser(user), token: generateToken(userId, sessionId) });
  } catch (error) {
    // Only a definitive 401 clears the cookie; a 409 race must keep it for the retry.
    if (error.status === 401) clearRefreshCookie(res);
    return next(error);
  }
};

export const logoutUser = async (req, res, next) => {
  try {
    await revokeByRefreshToken(parseCookies(req.headers.cookie)[REFRESH_COOKIE]);
    clearRefreshCookie(res);
    return res.status(200).json({ success: true, message: "Logged out successfully" });
  } catch (error) {
    return next(error);
  }
};

export const logoutEverywhere = async (req, res, next) => {
  try {
    const count = await revokeAllSessions(req.user.id);
    clearRefreshCookie(res);
    return res.status(200).json({ success: true, revoked: count });
  } catch (error) {
    return next(error);
  }
};

export const getSessions = async (req, res, next) => {
  try {
    return res.status(200).json({ success: true, sessions: await listSessions(req.user.id, req.sessionId) });
  } catch (error) {
    return next(error);
  }
};

export const deleteSession = async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) throw new HttpError(404, "Session not found");
    const count = await revokeSession(req.params.id, req.user.id); // scoped to the caller's own sessions
    if (count === 0) throw new HttpError(404, "Session not found");
    if (req.params.id === req.sessionId) clearRefreshCookie(res);
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

export const getCurrentUser = async (req, res) => {
  return res.status(200).json({ success: true, user: req.user });
};

export const googleAuthUser = async (req, res, next) => {
  try {
    if (!env.googleClientId) {
      return res.status(503).json({ success: false, message: "Google sign-in is not configured on this server" });
    }

    const idToken = requireString(req.body?.idToken, "Google ID token", { max: 4096 });

    // Google validates the signature and expiry of the token at this endpoint.
    const googleRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    if (!googleRes.ok) {
      return res.status(401).json({ success: false, message: "Invalid Google ID token" });
    }

    const payload = await googleRes.json();
    const issuerOk = payload.iss === "accounts.google.com" || payload.iss === "https://accounts.google.com";
    const verified = payload.email_verified === true || payload.email_verified === "true";
    const expired = Number(payload.exp) * 1000 < Date.now();

    if (payload.aud !== env.googleClientId || !issuerOk || !verified || expired || !payload.email) {
      return res.status(401).json({ success: false, message: "Google account could not be verified" });
    }

    const email = String(payload.email).toLowerCase();
    let user = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });

    if (user && isBotUser(user)) {
      return res.status(401).json({ success: false, message: "Google account could not be verified" });
    }

    if (!user) {
      const baseUsername = (email.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "").toLowerCase() || "user").slice(0, 24);
      let username = baseUsername;
      let suffix = 1;
      // eslint-disable-next-line no-await-in-loop
      while (await prisma.user.findFirst({ where: { username }, select: { id: true } })) {
        username = `${baseUsername}${suffix}`;
        suffix += 1;
      }

      // Random unusable password: Google users sign in through Google.
      const unusablePassword = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), BCRYPT_COST);
      user = await prisma.user.create({
        data: {
          name: String(payload.name || "Google User").slice(0, 80),
          username,
          email,
          password: unusablePassword,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Authentication successful",
      user: publicUser(user),
      token: await startSession(req, res, user),
    });
  } catch (error) {
    return next(error);
  }
};
