import { test, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { validateStoryInput, canViewStory, buildFeed, storyExpiry, STORY_TTL_MS, MAX_ACTIVE_STORIES } from "../utils/storyRules.js";
import { ValidationError } from "../utils/validate.js";

const id = (n) => { const h = (n % 16).toString(16); return `${h.repeat(8)}-${h.repeat(4)}-4${h.repeat(3)}-8${h.repeat(3)}-${h.repeat(12)}`; };
const [ME, FRIEND, FRIEND2, STRANGER] = [1, 2, 3, 4].map(id);
const [ATT, ATT2, ATT_VOICE, ATT_SENT, ST1, ST2] = [5, 6, 7, 8, 9, 10].map(id);

test("input: attachment required, caption trimmed and limited, audience rules", () => {
  assert.deepEqual(validateStoryInput({ attachmentId: ATT, caption: "  hi   there " }), { attachmentId: ATT, caption: "hi there", audience: "FRIENDS", userIds: [] });
  assert.deepEqual(validateStoryInput({ attachmentId: ATT, audience: "SELECTED", userIds: [FRIEND, FRIEND, FRIEND2] }).userIds, [FRIEND, FRIEND2]);
  for (const bad of [null, {}, { attachmentId: "x" }, { attachmentId: ATT, caption: "x".repeat(201) }, { attachmentId: ATT, caption: 5 }, { attachmentId: ATT, audience: "PUBLIC" },
    { attachmentId: ATT, audience: "SELECTED" }, { attachmentId: ATT, audience: "SELECTED", userIds: [] }, { attachmentId: ATT, audience: "SELECTED", userIds: ["nope"] }]) {
    assert.throws(() => validateStoryInput(bad), ValidationError, JSON.stringify(bad));
  }
});

test("stories last exactly 24 hours", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal(storyExpiry(now).getTime() - now.getTime(), STORY_TTL_MS);
  assert.equal(STORY_TTL_MS, 86400000);
});

test("visibility: author always; others only if friends, unexpired, and in the audience", () => {
  const base = { id: ST1, authorId: ME, audience: "FRIENDS", expiresAt: new Date(Date.now() + 10000) };
  const friends = new Set([FRIEND, FRIEND2]);
  assert.equal(canViewStory({ story: base, viewerId: ME, friendIds: friends }), true);
  assert.equal(canViewStory({ story: base, viewerId: FRIEND, friendIds: friends }), true);
  assert.equal(canViewStory({ story: base, viewerId: STRANGER, friendIds: friends }), false);
  const selected = { ...base, audience: "SELECTED" };
  assert.equal(canViewStory({ story: selected, viewerId: FRIEND, friendIds: friends, audienceUserIds: [FRIEND] }), true);
  assert.equal(canViewStory({ story: selected, viewerId: FRIEND2, friendIds: friends, audienceUserIds: [FRIEND] }), false);
  assert.equal(canViewStory({ story: selected, viewerId: STRANGER, friendIds: friends, audienceUserIds: [STRANGER] }), false); // listed but not a friend any more
  const expired = { ...base, expiresAt: new Date(Date.now() - 1) };
  assert.equal(canViewStory({ story: expired, viewerId: FRIEND, friendIds: friends }), false);
  assert.equal(canViewStory({ story: expired, viewerId: ME, friendIds: friends }), true); // authors can still reach their own
});

test("feed: your row first, then people with unseen stories, newest first", () => {
  const mk = (author, createdAt, viewed) => ({ authorId: author.id, author, createdAt: new Date(createdAt), viewed });
  const me = { id: ME }, a = { id: FRIEND }, b = { id: FRIEND2 };
  const feed = buildFeed([mk(a, 3000, true), mk(b, 1000, false), mk(me, 500, true), mk(a, 4000, true), mk(b, 2000, true)], ME);
  assert.deepEqual(feed.map((g) => g.author.id), [ME, FRIEND2, FRIEND]);
  assert.equal(feed[1].hasUnseen, true);
  assert.deepEqual(feed[2].stories.map((s) => +s.createdAt), [3000, 4000]); // oldest first inside a row
});

let db;
let deletedFiles;
const fake = {
  attachment: {
    findUnique: async ({ where }) => { const a = db.attachments.find((x) => x.id === where.id); return a ? { ...a, story: db.stories.find((s) => s.attachmentId === a.id) ? { id: "s" } : null } : null; },
    deleteMany: async ({ where }) => {
      const ids = where.id.in || [where.id];
      db.attachments = db.attachments.filter((a) => !ids.includes(a.id));
      db.stories = db.stories.filter((s) => !ids.includes(s.attachmentId)); // cascade
    },
  },
  story: {
    count: async ({ where }) => db.stories.filter((s) => s.authorId === where.authorId && s.expiresAt > where.expiresAt.gt).length,
    create: async ({ data }) => { const row = { id: id(11), ...data, audienceUsers: (data.audienceUsers?.create || []).map((a) => ({ userId: a.userId })), views: [] }; db.stories.push(row); return row; },
    findUnique: async ({ where }) => {
      const s = db.stories.find((x) => x.id === where.id);
      return s ? { ...s, attachment: db.attachments.find((a) => a.id === s.attachmentId) } : null;
    },
    findMany: async ({ where }) => db.stories.filter((s) => s.expiresAt <= where.expiresAt.lte).map((s) => ({ attachment: db.attachments.find((a) => a.id === s.attachmentId) })),
  },
  friendship: { findMany: async () => db.friendships },
  storyView: {
    create: async ({ data }) => { if (db.views.some((v) => v.storyId === data.storyId && v.viewerId === data.viewerId)) throw Object.assign(new Error("dup"), { code: "P2002" }); db.views.push({ ...data, viewedAt: new Date(), viewer: { id: data.viewerId } }); },
    findMany: async ({ where }) => db.views.filter((v) => v.storyId === where.storyId),
  },
};
let svc;
before(async () => {
  mock.module("../config/prisma.js", { namedExports: { prisma: fake } });
  mock.module("../services/storage.js", { namedExports: { getStorage: () => ({ delete: async (k) => { deletedFiles.push(k); } }) } });
  mock.module("../services/friendService.js", { namedExports: { getRelationships: async (me, ids) => new Map(ids.map((i) => [i, { relationship: [FRIEND, FRIEND2].includes(i) ? "friend" : "none" }])) } });
  svc = await import("../services/storyService.js");
});
beforeEach(() => {
  deletedFiles = [];
  db = {
    attachments: [
      { id: ATT, uploaderId: ME, messageId: null, kind: "IMAGE", storageKey: "attachments/a.png" },
      { id: ATT2, uploaderId: ME, messageId: null, kind: "VIDEO", storageKey: "attachments/b.mp4" },
      { id: ATT_VOICE, uploaderId: ME, messageId: null, kind: "AUDIO", storageKey: "attachments/c.ogg" },
      { id: ATT_SENT, uploaderId: ME, messageId: "m", kind: "IMAGE", storageKey: "attachments/d.png" },
    ],
    stories: [],
    views: [],
    friendships: [{ userAId: ME, userBId: FRIEND }, { userAId: FRIEND2, userBId: ME }],
  };
});

test("creating a story needs your own, unsent photo or video", async () => {
  const s = await svc.createStory(ME, { attachmentId: ATT, caption: "hi" });
  assert.ok(s.expiresAt > new Date());
  await assert.rejects(() => svc.createStory(ME, { attachmentId: ATT }), { status: 404 }); // already used by a story
  await assert.rejects(() => svc.createStory(FRIEND, { attachmentId: ATT2 }), { status: 404 }); // not theirs
  await assert.rejects(() => svc.createStory(ME, { attachmentId: ATT_SENT }), { status: 404 }); // already in a message
  await assert.rejects(() => svc.createStory(ME, { attachmentId: ATT_VOICE }), { status: 400 }); // audio
  await assert.rejects(() => svc.createStory(ME, { attachmentId: id(15) }), { status: 404 });
});

test("a selected audience may only contain friends", async () => {
  await assert.rejects(() => svc.createStory(ME, { attachmentId: ATT, audience: "SELECTED", userIds: [FRIEND, STRANGER] }), { status: 400 });
  await svc.createStory(ME, { attachmentId: ATT, audience: "SELECTED", userIds: [FRIEND] });
  assert.deepEqual(db.stories[0].audienceUsers, [{ userId: FRIEND }]);
});

test("the number of active stories is capped", async () => {
  db.stories = Array.from({ length: MAX_ACTIVE_STORIES }, (_, i) => ({ id: `s${i}`, authorId: ME, expiresAt: new Date(Date.now() + 1000) }));
  await assert.rejects(() => svc.createStory(ME, { attachmentId: ATT }), { status: 429 });
});

test("views are recorded once, never for the author, and only for people who may see the story", async () => {
  db.stories.push({ id: ST1, authorId: ME, attachmentId: ATT, audience: "FRIENDS", expiresAt: new Date(Date.now() + 10000), audienceUsers: [] });
  await svc.recordView(FRIEND, ST1);
  await svc.recordView(FRIEND, ST1);
  await svc.recordView(ME, ST1);
  assert.equal(db.views.length, 1);
  await assert.rejects(() => svc.recordView(STRANGER, ST1), { status: 404 });
  await assert.rejects(() => svc.recordView(FRIEND, "bad"), { status: 404 });
});

test("only the author sees the viewer list", async () => {
  db.stories.push({ id: ST1, authorId: ME, attachmentId: ATT, audience: "FRIENDS", expiresAt: new Date(Date.now() + 10000), audienceUsers: [] });
  await svc.recordView(FRIEND, ST1);
  assert.equal((await svc.listViewers(ME, ST1)).length, 1);
  await assert.rejects(() => svc.listViewers(FRIEND, ST1), { status: 404 });
});

test("story media is reachable only by people who may see the story", async () => {
  db.stories.push({ id: ST1, authorId: ME, attachmentId: ATT, audience: "SELECTED", expiresAt: new Date(Date.now() + 10000), audienceUsers: [{ userId: FRIEND }] });
  assert.equal(await svc.canViewStoryMedia(ME, ST1), true);
  assert.equal(await svc.canViewStoryMedia(FRIEND, ST1), true);
  assert.equal(await svc.canViewStoryMedia(FRIEND2, ST1), false); // friend, but not selected
  assert.equal(await svc.canViewStoryMedia(STRANGER, ST1), false);
  db.stories[0].expiresAt = new Date(Date.now() - 1);
  assert.equal(await svc.canViewStoryMedia(FRIEND, ST1), false);
});

test("deleting removes the story, its media row and the stored file; only the author can", async () => {
  db.stories.push({ id: ST1, authorId: ME, attachmentId: ATT, audience: "FRIENDS", expiresAt: new Date(Date.now() + 10000), audienceUsers: [] });
  await assert.rejects(() => svc.deleteStory(FRIEND, ST1), { status: 404 });
  await svc.deleteStory(ME, ST1);
  assert.equal(db.stories.length, 0);
  assert.equal(db.attachments.some((a) => a.id === ATT), false);
  assert.deepEqual(deletedFiles, ["attachments/a.png"]);
});

test("the sweep removes only expired stories and their files", async () => {
  db.stories.push({ id: ST1, authorId: ME, attachmentId: ATT, expiresAt: new Date(Date.now() - 1000) }, { id: ST2, authorId: ME, attachmentId: ATT2, expiresAt: new Date(Date.now() + 100000) });
  assert.equal(await svc.sweepExpiredStories(), 1);
  assert.deepEqual(db.stories.map((s) => s.id), [ST2]);
  assert.deepEqual(deletedFiles, ["attachments/a.png"]);
});
