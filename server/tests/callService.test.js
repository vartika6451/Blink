import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const id = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const [A, B, C, BOT] = [1, 2, 3, 4].map(id);
const CONV = id(5);
const GROUP = id(6);
const BOTCONV = id(7);

let db;
let events;
let online;
let notified;
let blocked;
let seq;

const reset = () => {
  seq = 0;
  events = [];
  notified = [];
  blocked = false;
  online = new Set([A, B]);
  db = {
    calls: [],
    members: [
      { userId: A, conversationId: CONV, type: "DIRECT" },
      { userId: B, conversationId: CONV, type: "DIRECT" },
      { userId: A, conversationId: GROUP, type: "GROUP" },
      { userId: B, conversationId: GROUP, type: "GROUP" },
      { userId: C, conversationId: GROUP, type: "GROUP" },
      { userId: A, conversationId: BOTCONV, type: "DIRECT" },
      { userId: BOT, conversationId: BOTCONV, type: "DIRECT" },
    ],
    users: { [A]: { id: A, name: "Ann", username: "ann", email: "a@x.io" }, [B]: { id: B, name: "Bob", username: "bob", email: "b@x.io" },
      [BOT]: { id: BOT, name: "Jarvis", username: "jarvis", email: "jarvis@blink.ai" } },
  };
};

const fakeClients = { has: (u) => online.has(u) };

const fake = {
  user: { findUnique: async ({ where }) => db.users[where.id] || null },
  conversationParticipant: {
    findMany: async ({ where }) =>
      db.members.filter((m) => m.conversationId === where.conversationId).map((m) => ({ ...m, user: db.users[m.userId] || { id: m.userId, name: "x", username: "x", email: "x@x.io" }, conversation: { type: m.type } })),
  },
  call: {
    create: async ({ data }) => { const row = { id: id(8 + 0) .replace(/8/g, String((++seq % 9) + 1)), status: "RINGING", createdAt: new Date(), ...data }; db.calls.push(row); return row; },
    updateMany: async ({ where, data }) => {
      const rows = db.calls.filter((c) => c.id === where.id && (!where.status || c.status === where.status));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  },
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../socket/registry.js", { namedExports: { clients: fakeClients, sendMessageToUser: (u, p) => { events.push([u, p.type, p.payload]); return true; } } });
  mock.module("../services/access.js", {
    namedExports: { isUuid: (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v), isConversationMember: async (u, c) => db.members.some((m) => m.userId === u && m.conversationId === c) },
  });
  mock.module("../services/friendService.js", {
    namedExports: { assertDirectMessagingAllowed: async () => { if (blocked) throw Object.assign(new Error("You can't send messages in this conversation"), { status: 403 }); } },
  });
  mock.module("../services/notificationService.js", { namedExports: { notify: async (u, t) => { notified.push([u, t]); } } });
  svc = await import("../services/callService.js");
});
beforeEach(() => { svc.__resetForTests(); reset(); });

const types = (user) => events.filter((e) => e[0] === user).map((e) => e[1]);
const lastCallId = () => events.find((e) => e[1] === "CALL_RINGING")[2].callId;

test("invite rings the callee and tells the caller", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "video" });
  assert.deepEqual(types(B), ["CALL_INCOMING"]);
  assert.deepEqual(types(A), ["CALL_RINGING"]);
  assert.equal(events.find((e) => e[1] === "CALL_INCOMING")[2].from.id, A);
  assert.equal(db.calls[0].status, "RINGING");
});

test("calls are one-to-one only, never with bots, never between blocked users, never to non-members", async () => {
  await assert.rejects(() => svc.invite(A, { conversationId: GROUP, callType: "audio" }), { status: 400 });
  await assert.rejects(() => svc.invite(A, { conversationId: BOTCONV, callType: "audio" }), { status: 400 });
  await assert.rejects(() => svc.invite(C, { conversationId: CONV, callType: "audio" }), { status: 404 });
  await assert.rejects(() => svc.invite(A, { conversationId: CONV, callType: "hologram" }), { status: 400 });
  blocked = true;
  await assert.rejects(() => svc.invite(A, { conversationId: CONV, callType: "audio" }), { status: 403 });
  assert.equal(events.length, 0);
});

test("an offline callee is reported honestly, recorded as missed, and notified", async () => {
  online.delete(B);
  await assert.rejects(() => svc.invite(A, { conversationId: CONV, callType: "audio" }), { status: 409, message: /offline/ });
  assert.equal(db.calls[0].status, "MISSED");
  assert.deepEqual(notified, [[B, "MISSED_CALL"]]);
  assert.equal(events.length, 0);
});

test("busy users cannot start or receive a second call", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  await assert.rejects(() => svc.invite(A, { conversationId: CONV, callType: "audio" }), { status: 409, message: /already in a call/ });
  await assert.rejects(() => svc.invite(B, { conversationId: CONV, callType: "audio" }), { status: 409 });
});

test("only the callee can accept; accept activates and informs the caller", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  const callId = lastCallId();
  await assert.rejects(() => svc.accept(A, callId), { status: 404 });
  await assert.rejects(() => svc.accept(C, callId), { status: 404 });
  await svc.accept(B, callId);
  assert.equal(db.calls[0].status, "ACTIVE");
  assert.ok(db.calls[0].answeredAt);
  assert.ok(types(A).includes("CALL_ACCEPTED"));
  await assert.rejects(() => svc.accept(B, callId), { status: 409 });
});

test("signals are relayed only between participants of an active call, and are sanitised", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "video" });
  const callId = lastCallId();
  assert.throws(() => svc.relaySignal(A, callId, { type: "offer", sdp: "v=0" }), { status: 409 }); // not connected yet
  await svc.accept(B, callId);
  events.length = 0;
  svc.relaySignal(A, callId, { type: "offer", sdp: "v=0", evil: "<script>" });
  assert.deepEqual(events, [[B, "CALL_SIGNAL", { callId, signal: { type: "offer", sdp: "v=0" } }]]);
  assert.throws(() => svc.relaySignal(C, callId, { type: "offer", sdp: "v=0" }), { status: 404 });
  assert.throws(() => svc.relaySignal(A, callId, { type: "bogus" }), { status: 400 });
});

test("reject, cancel and hang up finish the call, free both users, and notify the other side", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  let callId = lastCallId();
  await svc.reject(B, callId);
  assert.equal(db.calls[0].status, "REJECTED");
  assert.ok(types(A).includes("CALL_ENDED"));

  events.length = 0;
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  callId = events.find((e) => e[1] === "CALL_RINGING")[2].callId;
  await svc.cancel(A, callId);
  assert.equal(db.calls[1].status, "CANCELLED");
  assert.deepEqual(notified.at(-1), [B, "MISSED_CALL"]);
  await assert.rejects(() => svc.cancel(B, callId), { status: 404 }); // already finished

  events.length = 0;
  await svc.invite(B, { conversationId: CONV, callType: "audio" });
  callId = events.find((e) => e[1] === "CALL_RINGING")[2].callId;
  await svc.accept(A, callId);
  await svc.end(B, callId);
  assert.equal(db.calls[2].status, "ENDED");
  assert.ok(db.calls[2].endedAt);
  assert.ok(types(A).includes("CALL_ENDED"));
  await svc.invite(A, { conversationId: CONV, callType: "audio" }); // both are free again
});

test("ending while ringing is a cancel (caller) or a reject (callee)", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  await svc.end(A, lastCallId());
  assert.equal(db.calls[0].status, "CANCELLED");
  events.length = 0;
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  await svc.end(B, events.find((e) => e[1] === "CALL_RINGING")[2].callId);
  assert.equal(db.calls[1].status, "REJECTED");
});

test("a reconnecting callee is re-rung while the call is still ringing", async () => {
  await svc.invite(A, { conversationId: CONV, callType: "audio" });
  events.length = 0;
  await svc.handleConnect(B);
  assert.deepEqual(types(B), ["CALL_INCOMING"]);
});

test("invite rate limit", async () => {
  for (let i = 0; i < 10; i += 1) {
    await svc.invite(A, { conversationId: CONV, callType: "audio" });
    await svc.cancel(A, events.filter((e) => e[1] === "CALL_RINGING").at(-1)[2].callId);
  }
  await assert.rejects(() => svc.invite(A, { conversationId: CONV, callType: "audio" }), { status: 429 });
});
