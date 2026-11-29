import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { hashToken } from "../utils/sessionTokens.js";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

let db;
let closed;
let n;
const reset = () => { db = { sessions: [] }; closed = []; n = 0; };
const matches = (row, where) =>
  Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => matches(row, w));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("gt" in v) return row[k] > v.gt;
      if ("lt" in v) return row[k] < v.lt;
      return false;
    }
    return row[k] === v;
  });

const fake = {
  session: {
    create: async ({ data }) => { const row = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, previousTokenHash: null, revokedAt: null, createdAt: new Date(), lastUsedAt: new Date(), ...data }; db.sessions.push(row); return row; },
    findUnique: async ({ where }) => db.sessions.find((s) => (where.id ? s.id === where.id : s.tokenHash === where.tokenHash)) || null,
    findFirst: async ({ where }) => db.sessions.find((s) => matches(s, where)) || null,
    findMany: async ({ where }) => db.sessions.filter((s) => s.userId === where.userId && !s.revokedAt && s.expiresAt > where.expiresAt.gt).sort((a, b) => b.lastUsedAt - a.lastUsedAt),
    updateMany: async ({ where, data }) => {
      const rows = db.sessions.filter((s) => (!where.id || s.id === where.id) && (!where.userId || s.userId === where.userId) && (!where.tokenHash || s.tokenHash === where.tokenHash) && (where.revokedAt !== null || !s.revokedAt));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    deleteMany: async () => ({ count: 0 }),
  },
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../config/env.js", { namedExports: { env: { refreshTtlDays: 30 } } });
  mock.module("../socket/registry.js", { namedExports: { closeSessionSockets: (id) => closed.push(["session", id]), closeUserSockets: (id) => closed.push(["user", id]) } });
  svc = await import("../services/sessionService.js");
});
beforeEach(reset);

test("createSession stores only a hash of the refresh token", async () => {
  const { session, refreshToken } = await svc.createSession(U1, { ip: "1.2.3.4", userAgent: "UA" });
  assert.equal(session.tokenHash, hashToken(refreshToken));
  assert.ok(!JSON.stringify(db.sessions).includes(refreshToken));
  assert.ok(session.expiresAt > new Date(Date.now() + 29 * 86400000));
});

test("rotation issues a new token, and the old one stops being valid", async () => {
  const { refreshToken: t1 } = await svc.createSession(U1);
  const r = await svc.rotateSession(t1);
  assert.equal(r.userId, U1);
  assert.notEqual(r.refreshToken, t1);
  const again = await svc.rotateSession(r.refreshToken); // the new token works
  assert.ok(again.refreshToken);
});

test("an old token replayed within the grace window is a harmless race (409), session stays alive", async () => {
  const { refreshToken: t1 } = await svc.createSession(U1);
  const r = await svc.rotateSession(t1);
  await assert.rejects(() => svc.rotateSession(t1), { status: 409, code: "REFRESH_IN_PROGRESS" });
  assert.equal(db.sessions[0].revokedAt, null);
  await svc.rotateSession(r.refreshToken); // legitimate client carries on
});

test("an old token replayed after the grace window revokes the whole session", async () => {
  const { refreshToken: t1 } = await svc.createSession(U1);
  const r = await svc.rotateSession(t1);
  db.sessions[0].lastUsedAt = new Date(Date.now() - 60_000);
  await assert.rejects(() => svc.rotateSession(t1), { status: 401 });
  assert.ok(db.sessions[0].revokedAt);
  assert.deepEqual(closed.at(-1), ["session", db.sessions[0].id]);
  await assert.rejects(() => svc.rotateSession(r.refreshToken), { status: 401 }); // even the newest token is now dead
});

test("unknown, malformed, expired and revoked tokens are all plain 401s", async () => {
  await assert.rejects(() => svc.rotateSession(undefined), { status: 401 });
  await assert.rejects(() => svc.rotateSession("short"), { status: 401 });
  await assert.rejects(() => svc.rotateSession("x".repeat(43)), { status: 401 });
  const { refreshToken } = await svc.createSession(U1);
  db.sessions[0].expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(() => svc.rotateSession(refreshToken), { status: 401 });
  db.sessions[0].expiresAt = new Date(Date.now() + 100000);
  db.sessions[0].revokedAt = new Date();
  await assert.rejects(() => svc.rotateSession(refreshToken), { status: 401 });
});

test("getActiveSession accepts only live sessions", async () => {
  const { session } = await svc.createSession(U1);
  assert.equal((await svc.getActiveSession(session.id)).userId, U1);
  assert.equal(await svc.getActiveSession("not-a-uuid"), null);
  assert.equal(await svc.getActiveSession(undefined), null);
  db.sessions[0].revokedAt = new Date();
  assert.equal(await svc.getActiveSession(session.id), null);
  db.sessions[0].revokedAt = null;
  db.sessions[0].expiresAt = new Date(Date.now() - 1);
  assert.equal(await svc.getActiveSession(session.id), null);
});

test("revokeSession is scoped to the owner, closes sockets, and logout revokes by token", async () => {
  const a = await svc.createSession(U1);
  assert.equal(await svc.revokeSession(a.session.id, U2), 0); // someone else's session
  assert.equal(db.sessions[0].revokedAt, null);
  assert.equal(await svc.revokeSession(a.session.id, U1), 1);
  assert.deepEqual(closed.at(-1), ["session", a.session.id]);

  const b = await svc.createSession(U1);
  assert.equal(await svc.revokeByRefreshToken(b.refreshToken), 1);
  assert.equal(await svc.revokeByRefreshToken("nope"), 0);
  assert.equal(await svc.revokeByRefreshToken(undefined), 0);
});

test("revokeAllSessions revokes every session of the user only", async () => {
  await svc.createSession(U1);
  await svc.createSession(U1);
  await svc.createSession(U2);
  assert.equal(await svc.revokeAllSessions(U1), 2);
  assert.equal(db.sessions.filter((s) => s.revokedAt).length, 2);
  assert.equal(db.sessions.find((s) => s.userId === U2).revokedAt, null);
  assert.deepEqual(closed.at(-1), ["user", U1]);
});

test("listSessions marks the current device and hides revoked ones", async () => {
  const a = await svc.createSession(U1, { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537" });
  const b = await svc.createSession(U1, { userAgent: "Mozilla/5.0 (iPhone) Safari/604" });
  await svc.revokeSession(b.session.id, U1);
  const list = await svc.listSessions(U1, a.session.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].current, true);
  assert.equal(list[0].device, "Chrome on Windows");
  assert.ok(!("tokenHash" in list[0]));
});
