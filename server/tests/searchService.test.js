import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const FOREIGN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

let captured;
let rows;
const fake = {
  message: {
    findMany: async (args) => {
      captured = args;
      return rows;
    },
  },
};

let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../services/access.js", {
    namedExports: {
      isUuid: (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v),
      isConversationMember: async (u, c) => u === ME && c === CONV,
    },
  });
  svc = await import("../services/searchService.js");
});
beforeEach(() => {
  captured = null;
  rows = [];
});

const row = (n, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  conversationId: CONV,
  senderId: OTHER,
  text: `message ${n}`,
  createdAt: new Date(Date.UTC(2026, 0, n)),
  deletedAt: null,
  sender: { id: OTHER, name: "Sam", username: "sam" },
  conversation: { id: CONV, type: "DIRECT", title: null, participants: [{ user: { name: "Sam" } }] },
  ...extra,
});

test("every search query is scoped to conversations the caller belongs to and excludes deleted messages", async () => {
  await svc.searchMessages(ME, { q: "meeting" });
  assert.deepEqual(captured.where.conversation.participants, { some: { userId: ME } });
  assert.equal(captured.where.deletedAt, null);
});

test("keywords become AND-ed case-insensitive contains filters", async () => {
  await svc.searchMessages(ME, { q: "meeting budget" });
  assert.deepEqual(captured.where.AND.slice(0, 2), [
    { text: { contains: "meeting", mode: "insensitive" } },
    { text: { contains: "budget", mode: "insensitive" } },
  ]);
});

test("from me, from a name, and date ranges are translated into filters", async () => {
  await svc.searchMessages(ME, { q: "dinner from me last week" });
  assert.equal(captured.where.senderId, ME);
  assert.ok(captured.where.createdAt.gte instanceof Date && captured.where.createdAt.lt instanceof Date);

  await svc.searchMessages(ME, { q: "dinner from Sam" });
  assert.equal(captured.where.senderId, undefined);
  assert.equal(captured.where.AND.at(-1).sender.OR[0].name.contains, "sam");
});

test("restricting to one conversation requires membership (404 otherwise, no query run)", async () => {
  await assert.rejects(() => svc.searchMessages(ME, { q: "hello", conversationId: FOREIGN }), { status: 404 });
  assert.equal(captured, null);
  await assert.rejects(() => svc.searchMessages(ME, { q: "hello", conversationId: "not-a-uuid" }), { status: 404 });
  await svc.searchMessages(ME, { q: "hello", conversationId: CONV });
  assert.equal(captured.where.conversation.id, CONV);
  assert.deepEqual(captured.where.conversation.participants, { some: { userId: ME } });
});

test("pagination returns nextCursor only when more rows exist, and the cursor feeds the next query", async () => {
  rows = [row(5), row(4), row(3)];
  const page = await svc.searchMessages(ME, { q: "meeting", limit: 2 });
  assert.equal(page.results.length, 2);
  assert.ok(page.nextCursor);
  assert.equal(captured.take, 3);

  await svc.searchMessages(ME, { q: "meeting", limit: 2, cursor: page.nextCursor });
  const cursorClause = captured.where.AND.at(-1).OR;
  assert.ok(cursorClause[0].createdAt.lt instanceof Date);

  rows = [row(1)];
  assert.equal((await svc.searchMessages(ME, { q: "meeting", limit: 2 })).nextCursor, null);
});

test("results include a readable conversation name and a description of how the query was understood", async () => {
  rows = [row(1), row(2, { conversation: { id: CONV, type: "GROUP", title: "Crew", participants: [] } })];
  const r = await svc.searchMessages(ME, { q: "meeting last week" });
  assert.equal(r.results[0].conversation.name, "Sam");
  assert.equal(r.results[1].conversation.name, "Crew");
  assert.equal(r.results[1].conversation.isGroup, true);
  assert.deepEqual(r.query.description, ['containing "meeting"', "last week"]);
});

test("invalid queries are rejected before touching the database", async () => {
  await assert.rejects(() => svc.searchMessages(ME, { q: "x" }), { status: 400 });
  await assert.rejects(() => svc.searchMessages(ME, { q: "find messages" }), { status: 400 });
  assert.equal(captured, null);
});
