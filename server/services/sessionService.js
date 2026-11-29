// services/sessionService.js
// Login sessions with rotating, single-use refresh tokens and replay detection.
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { closeSessionSockets, closeUserSockets } from "../socket/registry.js";
import { HttpError, isUuid } from "../utils/validate.js";
import { generateRefreshToken, hashToken, describeDevice, ROTATION_GRACE_MS } from "../utils/sessionTokens.js";

const ttlMs = () => env.refreshTtlDays * 24 * 60 * 60 * 1000;
const unauthorized = () => new HttpError(401, "Session expired. Please sign in again.");
const inProgress = () => Object.assign(new HttpError(409, "Refresh already in progress"), { code: "REFRESH_IN_PROGRESS" });

const clip = (value, max) => (value ? String(value).slice(0, max) : null);

export const createSession = async (userId, { ip, userAgent } = {}) => {
  const refreshToken = generateRefreshToken();
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(refreshToken),
      ip: clip(ip, 64),
      userAgent: clip(userAgent, 300),
      expiresAt: new Date(Date.now() + ttlMs()),
    },
  });
  // Opportunistic cleanup of long-dead sessions; never blocks or fails the login.
  prisma.session
    .deleteMany({ where: { OR: [{ expiresAt: { lt: new Date(Date.now() - 24 * 3600 * 1000) } }, { revokedAt: { lt: new Date(Date.now() - 30 * 24 * 3600 * 1000) } }] } })
    .catch(() => {});
  return { session, refreshToken };
};

/**
 * Exchanges a refresh token for a new one. Each token works once.
 * A token that was already rotated away is either a harmless cross-tab race (within a few seconds)
 * or a replay of a stolen token, in which case the whole session is revoked.
 */
export const rotateSession = async (refreshToken, { ip, userAgent } = {}) => {
  if (typeof refreshToken !== "string" || refreshToken.length < 20 || refreshToken.length > 200) throw unauthorized();
  const hash = hashToken(refreshToken);
  const now = new Date();

  const current = await prisma.session.findUnique({ where: { tokenHash: hash } });
  if (current) {
    if (current.revokedAt || current.expiresAt <= now) throw unauthorized();

    const nextToken = generateRefreshToken();
    // Conditional update: if another request rotated this token first, this one loses cleanly.
    const { count } = await prisma.session.updateMany({
      where: { id: current.id, tokenHash: hash, revokedAt: null },
      data: {
        tokenHash: hashToken(nextToken),
        previousTokenHash: hash,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + ttlMs()),
        ip: clip(ip, 64) ?? current.ip,
        userAgent: clip(userAgent, 300) ?? current.userAgent,
      },
    });
    if (count === 0) throw inProgress();
    return { sessionId: current.id, userId: current.userId, refreshToken: nextToken };
  }

  const replayed = await prisma.session.findFirst({ where: { previousTokenHash: hash } });
  if (replayed) {
    if (!replayed.revokedAt && now - replayed.lastUsedAt < ROTATION_GRACE_MS) throw inProgress();
    await revokeSession(replayed.id); // a used token came back later: treat the session as compromised
    console.warn(`[AUTH] refresh token replay detected; session ${replayed.id} revoked`);
  }
  throw unauthorized();
};

/** Returns the session if it exists, is not revoked and has not expired; otherwise null. */
export const getActiveSession = async (sessionId) => {
  if (!isUuid(sessionId)) return null;
  const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { id: true, userId: true, revokedAt: true, expiresAt: true } });
  return session && !session.revokedAt && session.expiresAt > new Date() ? session : null;
};

export const revokeSession = async (sessionId, userId) => {
  const { count } = await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null, ...(userId ? { userId } : {}) },
    data: { revokedAt: new Date() },
  });
  if (count > 0) closeSessionSockets(sessionId);
  return count;
};

export const revokeByRefreshToken = async (refreshToken) => {
  if (typeof refreshToken !== "string" || refreshToken.length > 200) return 0;
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(refreshToken) }, select: { id: true } });
  return session ? revokeSession(session.id) : 0;
};

export const revokeAllSessions = async (userId) => {
  const { count } = await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  closeUserSockets(userId);
  return count;
};

export const listSessions = async (userId, currentSessionId) => {
  const rows = await prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: "desc" },
    take: 50,
  });
  return rows.map((s) => ({
    id: s.id,
    device: describeDevice(s.userAgent),
    ip: s.ip,
    createdAt: s.createdAt,
    lastUsedAt: s.lastUsedAt,
    current: s.id === currentSessionId,
  }));
};
