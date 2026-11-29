import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const id = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const [OWNER, ADMIN, M1, M2, STRANGER, FRIEND_ONLY] = [1, 2, 3, 4, 5, 6].map(id);
const GROUP = id(7);
const DIRECT = id(8);

let db;
let clock;
const reset = () => {
  clock = 0;
  const at = () => new Date(++clock * 1000);
  db = {
    conversations: [
      { id: GROUP, type: "GROUP", title: "Crew", description: null, createdAt: new Date(0) },
      { id: DIRECT, type: "DIRECT", title: null },
    ],
    parts: [
      { id: "p1", userId: OWNER, conversationId: GROUP, role: "OWNER", joinedAt: at() },
      { id: "p2", userId: ADMIN, conversationId: GROUP, role: "ADMIN", joinedAt: at() },
      { id: "p3", userId: M1, conversationId: GROUP, role: "MEMBER", joinedAt: at() },
      { id: "p4", userId: OWNER, conversationId: DIRECT, role: "MEMBER", joinedAt: at() },
    ],
    friends: new Set([OWNER + ">" + M2, OWNER + ">" + FRIEND_ONLY, ADMIN + ">" + M2, OWNER + ">" + ADMIN, OWNER + ">" + M1]),
    notified: [],
    events: [],
  };
  seq = 100;
};
let seq;

const keyOf = (w) => w.userId_conversationId;
const find = (userId, conversationId) => db.parts.find((p) => p.userId === userId && p.conversationId === conversationId);

const fake = {
  conversationParticipant: {
    findUnique: async ({ where, include }) => {
      const k = keyOf(where);
      const p = find(k.userId, k.conversationId);
      if (!p) return null;
      return include?.conversation ? { ...p, conversation: db.conversations.find((c) => c.id === p.conversationId) } : p;
    },
    findMany: async ({ where, include }) => {
      let rows = db.parts.filter((p) => p.conversationId === where.conversationId);
      if (include?.user) rows = rows.map((p) => ({ ...p, user: { id: p.userId, name: "n", username: "u", profileImage: "" } }));
      return rows;
    },
    createMany: async ({ data }) => { data.forEach((d) => db.parts.push({ id: `p${++seq}`, joinedAt: new Date(), ...d })); },
    delete: async ({ where }) => {
      const k = keyOf(where);
      db.parts = db.parts.filter((p) => !(p.userId === k.userId && p.conversationId === k.conversationId));
    },
    update: async ({ where, data }) => {
      const row = where.id ? db.parts.find((p) => p.id === where.id) : find(keyOf(where).userId, keyOf(where).conversationId);
      Object.assign(row, data);
    },
    updateMany: async ({ where, data }) => {
      const rows = db.parts.filter((p) => p.userId === where.userId && p.conversationId === where.conversationId && (!where.role?.not || p.role !== where.role.not));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  },
  conversation: {
    findUnique: async ({ where }) => db.conversations.find((c) => c.id === where.id),
    create: async ({ data }) => {
      const c = { id: id(9), type: data.type, title: data.title, description: data.description };
      db.conversations.push(c);
      data.participants.create.forEach((p) => db.parts.push({ id: `p${++seq}`, conversationId: c.id, joinedAt: new Date(), ...p }));
      return c;
    },
    update: async ({ where, data }) => Object.assign(db.conversations.find((c) => c.id === where.id), data),
    delete: async ({ where }) => {
      db.conversations = db.conversations.filter((c) => c.id !== where.id);
      db.parts = db.parts.filter((p) => p.conversationId !== where.id);
    },
  },
  user: { findUnique: async () => ({ name: "Someone" }) },
  $transaction: async (fn) => fn(fake),
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../services/friendService.js", {
    namedExports: {
      getRelationships: async (me, ids) => new Map(ids.map((i) => [i, { relationship: db.friends.has(me + ">" + i) ? "friend" : "none" }])),
    },
  });
  mock.module("../services/notificationService.js", {
    namedExports: { notify: async (userId, type) => { db.notified.push([userId, type]); } },
  });
  mock.module("../socket/registry.js", {
    namedExports: { sendMessageToUser: (userId, payload) => { db.events.push([userId, payload.type]); } },
  });
  svc = await import("../services/groupService.js");
});
beforeEach(reset);

test("createGroup needs 3+ people, only friends, and makes the creator OWNER", async () => {
  await assert.rejects(() => svc.createGroup(OWNER, { title: "x", memberIds: [M2] }), { status: 400 });
  await assert.rejects(() => svc.createGroup(OWNER, { title: "x", memberIds: [M2, STRANGER] }), { status: 400 });
  const c = await svc.createGroup(OWNER, { title: "New", memberIds: [M2, FRIEND_ONLY, OWNER] });
  const parts = db.parts.filter((p) => p.conversationId === c.id);
  assert.equal(parts.length, 3);
  assert.equal(parts.find((p) => p.userId === OWNER).role, "OWNER");
  assert.deepEqual(db.notified.map((n) => n[1]), ["GROUP_ADDED", "GROUP_ADDED"]);
});

test("direct conversations and non-members are 404 for every group operation", async () => {
  await assert.rejects(() => svc.getGroup(OWNER, DIRECT), { status: 404 });
  await assert.rejects(() => svc.getGroup(STRANGER, GROUP), { status: 404 });
  await assert.rejects(() => svc.updateGroup(STRANGER, GROUP, { title: "x" }), { status: 404 });
  await assert.rejects(() => svc.leaveGroup(STRANGER, GROUP), { status: 404 });
  await assert.rejects(() => svc.getGroup(OWNER, "not-a-uuid"), { status: 404 });
});

test("getGroup returns members with roles and the caller's role", async () => {
  const g = await svc.getGroup(M1, GROUP);
  assert.equal(g.myRole, "MEMBER");
  assert.deepEqual(g.members.map((m) => m.role), ["OWNER", "ADMIN", "MEMBER"]);
});

test("only managers can edit or add; members get 403", async () => {
  await assert.rejects(() => svc.updateGroup(M1, GROUP, { title: "hax" }), { status: 403 });
  await assert.rejects(() => svc.addMembers(M1, GROUP, [M2]), { status: 403 });
  await svc.updateGroup(ADMIN, GROUP, { title: "Renamed" });
  assert.equal(db.conversations[0].title, "Renamed");
  await assert.rejects(() => svc.updateGroup(OWNER, GROUP, {}), { status: 400 });
});

test("addMembers requires friendship with the adder, skips existing members, and notifies", async () => {
  await assert.rejects(() => svc.addMembers(OWNER, GROUP, [STRANGER]), { status: 400 });
  const added = await svc.addMembers(ADMIN, GROUP, [M2, M1]);
  assert.deepEqual(added, [M2]);
  assert.equal(find(M2, GROUP).role, "MEMBER");
  assert.deepEqual(db.notified, [[M2, "GROUP_ADDED"]]);
});

test("removeMember follows the role matrix", async () => {
  await assert.rejects(() => svc.removeMember(M1, GROUP, ADMIN), { status: 403 });
  await assert.rejects(() => svc.removeMember(ADMIN, GROUP, OWNER), { status: 403 });
  await assert.rejects(() => svc.removeMember(OWNER, GROUP, OWNER), { status: 400 });
  await svc.removeMember(ADMIN, GROUP, M1);
  assert.equal(find(M1, GROUP), undefined);
  await svc.removeMember(OWNER, GROUP, ADMIN);
  assert.equal(find(ADMIN, GROUP), undefined);
  assert.ok(db.events.some(([u, t]) => u === M1 && t === "GROUP_REMOVED"));
});

test("only the owner changes roles, and never the owner's role", async () => {
  await assert.rejects(() => svc.setMemberRole(ADMIN, GROUP, M1, "ADMIN"), { status: 403 });
  await svc.setMemberRole(OWNER, GROUP, M1, "ADMIN");
  assert.equal(find(M1, GROUP).role, "ADMIN");
  await assert.rejects(() => svc.setMemberRole(OWNER, GROUP, M1, "OWNER"), { status: 400 });
  await assert.rejects(() => svc.setMemberRole(OWNER, GROUP, OWNER, "MEMBER"), { status: 400 });
  await assert.rejects(() => svc.setMemberRole(OWNER, GROUP, STRANGER, "ADMIN"), { status: 404 });
});

test("transferOwnership swaps roles and is owner-only", async () => {
  await assert.rejects(() => svc.transferOwnership(ADMIN, GROUP, M1), { status: 403 });
  await assert.rejects(() => svc.transferOwnership(OWNER, GROUP, STRANGER), { status: 404 });
  await svc.transferOwnership(OWNER, GROUP, M1);
  assert.equal(find(M1, GROUP).role, "OWNER");
  assert.equal(find(OWNER, GROUP).role, "ADMIN");
});

test("owner leaving promotes the earliest admin; the last member leaving deletes the group", async () => {
  await svc.leaveGroup(OWNER, GROUP);
  assert.equal(find(ADMIN, GROUP).role, "OWNER");
  assert.equal(find(OWNER, GROUP), undefined);
  await svc.leaveGroup(M1, GROUP);
  await svc.leaveGroup(ADMIN, GROUP);
  assert.equal(db.conversations.some((c) => c.id === GROUP), false);
});
