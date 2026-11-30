import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ALLOWED_TTL_SECONDS, validateTtl, computeExpiry, notExpired } from "../utils/disappearing.js";
import { ValidationError } from "../utils/validate.js";

test("only the offered timers are accepted; null turns it off", () => {
  for (const ok of ALLOWED_TTL_SECONDS) assert.equal(validateTtl(ok), ok);
  assert.equal(validateTtl(null), null);
  for (const bad of [0, 1, 59, -3600, "3600", undefined, 3600.5, 10 ** 9]) assert.throws(() => validateTtl(bad), ValidationError, String(bad));
});

test("expiry time is now plus the timer, or null when off", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal(computeExpiry(86400, now).toISOString(), "2026-01-02T00:00:00.000Z");
  assert.equal(computeExpiry(null, now), null);
  assert.equal(computeExpiry(undefined, now), null);
});

test("notExpired keeps never-expiring messages and ones expiring in the future", () => {
  const now = new Date(1000);
  assert.deepEqual(notExpired(now), { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
});

const CONV1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONV2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
let db;
let events;
let deletedKeys;
const fake = {
  conversation: { findUnique: async ({ where }) => db.conversations.find((c) => c.id === where.id) || null },
  message: {
    findMany: async ({ where, take }) => db.messages.filter((m) => m.expiresAt && m.expiresAt <= where.expiresAt.lte).slice(0, take).map(({ id, conversationId }) => ({ id, conversationId })),
    deleteMany: async ({ where }) => { db.messages = db.messages.filter((m) => !where.id.in.includes(m.id)); },
  },
  attachment: { findMany: async ({ where }) => db.attachments.filter((a) => where.messageId.in.includes(a.messageId)) },
};
let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../services/storage.js", { namedExports: { getStorage: () => ({ delete: async (key) => { deletedKeys.push(key); } }) } });
  mock.module("../services/realtime.js", { namedExports: { broadcastToConversation: async (c, p) => { events.push([c, p.type, p.payload.messageIds]); } } });
  svc = await import("../services/expiryService.js");
});
beforeEach(() => {
  events = [];
  deletedKeys = [];
  const past = new Date(Date.now() - 1000);
  const future = new Date(Date.now() + 60000);
  db = {
    conversations: [{ id: CONV1, disappearAfterSeconds: 3600 }, { id: CONV2, disappearAfterSeconds: null }],
    messages: [
      { id: "m1", conversationId: CONV1, expiresAt: past },
      { id: "m2", conversationId: CONV1, expiresAt: past },
      { id: "m3", conversationId: CONV2, expiresAt: past },
      { id: "m4", conversationId: CONV1, expiresAt: future },
      { id: "m5", conversationId: CONV1, expiresAt: null },
    ],
    attachments: [{ messageId: "m1", storageKey: "attachments/a.png" }, { messageId: "m4", storageKey: "attachments/keep.png" }],
  };
});

test("expiryFor uses the conversation's timer", async () => {
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal((await svc.expiryFor(CONV1, now)).toISOString(), "2026-01-01T01:00:00.000Z");
  assert.equal(await svc.expiryFor(CONV2, now), null);
  assert.equal(await svc.expiryFor("missing", now), null);
});

test("the sweep deletes only expired messages, removes their files, and tells each conversation", async () => {
  assert.equal(await svc.sweepExpired(), 3);
  assert.deepEqual(db.messages.map((m) => m.id), ["m4", "m5"]);
  assert.deepEqual(deletedKeys, ["attachments/a.png"]); // the future message's file is kept
  assert.deepEqual(events.sort(), [[CONV1, "MESSAGES_EXPIRED", ["m1", "m2"]], [CONV2, "MESSAGES_EXPIRED", ["m3"]]].sort());
  assert.equal(await svc.sweepExpired(), 0); // nothing left to do
});
