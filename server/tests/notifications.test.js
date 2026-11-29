import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { validatePrefs, resolvePrefs, isTypeEnabled, NOTIFICATION_TYPES } from "../utils/notificationPrefs.js";
import { ValidationError } from "../utils/validate.js";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

let db;
let n;
const reset = () => { n = 0; db = { notifications: [], settings: [] }; };
const id = () => `88888888-8888-4888-8888-${String(++n).padStart(12, "0")}`;

const fake = {
  userSettings: {
    findUnique: async ({ where }) => db.settings.find((s) => s.userId === where.userId) || null,
    upsert: async ({ where, create, update }) => {
      const ex = db.settings.find((s) => s.userId === where.userId);
      if (ex) Object.assign(ex, update); else db.settings.push({ ...create });
    },
  },
  notification: {
    create: async ({ data }) => { const row = { id: id(), readAt: null, createdAt: new Date(), ...data }; db.notifications.push(row); return row; },
    updateMany: async ({ where, data }) => {
      const rows = db.notifications.filter((r) => r.userId === where.userId && (where.id === undefined || r.id === where.id) && (where.readAt !== null || r.readAt === null));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    findFirst: async ({ where }) => db.notifications.find((r) => r.id === where.id && r.userId === where.userId) || null,
    count: async ({ where }) => db.notifications.filter((r) => r.userId === where.userId && r.readAt === null).length,
  },
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  svc = await import("../services/notificationService.js");
});
beforeEach(reset);

test("validatePrefs accepts known boolean keys only", () => {
  assert.deepEqual(validatePrefs({ FRIEND_REQUEST: false }), { FRIEND_REQUEST: false });
  assert.throws(() => validatePrefs({ NOPE: true }), ValidationError);
  assert.throws(() => validatePrefs({ FRIEND_REQUEST: "no" }), ValidationError);
  assert.throws(() => validatePrefs([]), ValidationError);
  assert.throws(() => validatePrefs(null), ValidationError);
  assert.throws(() => validatePrefs({ __proto__x: 1 }), ValidationError);
});

test("resolvePrefs defaults every type to enabled", () => {
  const all = resolvePrefs(undefined);
  assert.deepEqual(Object.keys(all), NOTIFICATION_TYPES);
  assert.ok(Object.values(all).every(Boolean));
  assert.equal(resolvePrefs({ CALL_REMINDER: false }).CALL_REMINDER, false);
  assert.equal(isTypeEnabled({ CALL_REMINDER: false }, "FRIEND_REQUEST"), true);
});

test("notify creates a notification and respects disabled types", async () => {
  const made = await svc.notify(U1, "FRIEND_REQUEST", { title: "Hi", data: { userId: U2 } });
  assert.equal(made.read, false);
  assert.equal(db.notifications.length, 1);

  await svc.updatePrefs(U1, { FRIEND_REQUEST: false });
  const skipped = await svc.notify(U1, "FRIEND_REQUEST", { title: "Hi again" });
  assert.equal(skipped, null);
  assert.equal(db.notifications.length, 1);

  const other = await svc.notify(U1, "CALL_REMINDER", { title: "Call" });
  assert.ok(other);
});

test("notify ignores unknown types and never throws", async () => {
  assert.equal(await svc.notify(U1, "NOT_A_TYPE", { title: "x" }), null);
  const original = fake.notification.create;
  fake.notification.create = async () => { throw new Error("db down"); };
  try {
    assert.equal(await svc.notify(U1, "FRIEND_REQUEST", { title: "x" }), null);
  } finally {
    fake.notification.create = original;
  }
});

test("updatePrefs merges with existing preferences", async () => {
  await svc.updatePrefs(U1, { FRIEND_REQUEST: false });
  const prefs = await svc.updatePrefs(U1, { CALL_REMINDER: false });
  assert.equal(prefs.FRIEND_REQUEST, false);
  assert.equal(prefs.CALL_REMINDER, false);
  assert.equal(prefs.SCHEDULED_MESSAGE_SENT, true);
});

test("markRead only affects the owner's notification and is idempotent", async () => {
  const mine = await svc.notify(U1, "FRIEND_REQUEST", { title: "a" });
  await assert.rejects(() => svc.markRead(U2, mine.id), { status: 404 });
  await svc.markRead(U1, mine.id);
  await svc.markRead(U1, mine.id); // already read: no error
  assert.equal(await svc.unreadCount(U1), 0);
  await assert.rejects(() => svc.markRead(U1, "bad-id"), { status: 404 });
});

test("markAllRead clears only the caller's notifications", async () => {
  await svc.notify(U1, "FRIEND_REQUEST", { title: "a" });
  await svc.notify(U1, "CALL_REMINDER", { title: "b" });
  await svc.notify(U2, "CALL_REMINDER", { title: "c" });
  assert.equal(await svc.markAllRead(U1), 2);
  assert.equal(await svc.unreadCount(U1), 0);
  assert.equal(await svc.unreadCount(U2), 1);
});
