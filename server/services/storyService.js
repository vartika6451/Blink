// services/storyService.js
import { prisma } from "../config/prisma.js";
import { getStorage } from "./storage.js";
import { getRelationships } from "./friendService.js";
import { HttpError, isUuid } from "../utils/validate.js";
import { MAX_ACTIVE_STORIES, storyExpiry, validateStoryInput, canViewStory, buildFeed } from "../utils/storyRules.js";

const AUTHOR_SELECT = { id: true, name: true, username: true, profileImage: true };
const notFound = () => new HttpError(404, "Story not found");

const friendIdsOf = async (userId) => {
  const rows = await prisma.friendship.findMany({ where: { OR: [{ userAId: userId }, { userBId: userId }] }, select: { userAId: true, userBId: true } });
  return new Set(rows.map((r) => (r.userAId === userId ? r.userBId : r.userAId)));
};

const publicMedia = (a) => ({ id: a.id, kind: a.kind, mime: a.mime, size: a.size, name: a.originalName });

export const createStory = async (userId, input) => {
  const { attachmentId, caption, audience, userIds } = validateStoryInput(input);
  const now = new Date();

  const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId }, include: { story: { select: { id: true } } } });
  if (!attachment || attachment.uploaderId !== userId || attachment.messageId || attachment.story) throw new HttpError(404, "Upload not found");
  if (attachment.kind !== "IMAGE" && attachment.kind !== "VIDEO") throw new HttpError(400, "Stories can be photos or videos");

  const active = await prisma.story.count({ where: { authorId: userId, expiresAt: { gt: now } } });
  if (active >= MAX_ACTIVE_STORIES) throw new HttpError(429, `You can have up to ${MAX_ACTIVE_STORIES} active stories`);

  if (audience === "SELECTED") {
    const relationships = await getRelationships(userId, userIds);
    if (userIds.some((id) => relationships.get(id)?.relationship !== "friend")) throw new HttpError(400, "You can only share with your friends");
  }

  const story = await prisma.story.create({
    data: {
      authorId: userId,
      attachmentId,
      caption,
      audience,
      expiresAt: storyExpiry(now),
      ...(audience === "SELECTED" ? { audienceUsers: { create: userIds.map((id) => ({ userId: id })) } } : {}),
    },
  });
  return { id: story.id, expiresAt: story.expiresAt };
};

/** Stories the viewer may see right now, grouped by author. */
export const listFeed = async (userId) => {
  const now = new Date();
  const friendIds = [...(await friendIdsOf(userId))];
  const rows = await prisma.story.findMany({
    where: {
      expiresAt: { gt: now },
      OR: [
        { authorId: userId },
        { authorId: { in: friendIds }, OR: [{ audience: "FRIENDS" }, { audienceUsers: { some: { userId } } }] },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: 300,
    include: { author: { select: AUTHOR_SELECT }, attachment: true, views: { where: { viewerId: userId }, select: { id: true } } },
  });

  const stories = rows.map((s) => ({
    id: s.id,
    authorId: s.authorId,
    author: s.author,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    caption: s.caption,
    audience: s.authorId === userId ? s.audience : undefined, // only the author sees how it is shared
    media: publicMedia(s.attachment),
    viewed: s.authorId === userId || s.views.length > 0,
  }));
  return buildFeed(stories, userId);
};

/** Loads a story and checks the viewer's right to see it. Everyone else gets the same 404. */
const loadViewable = async (userId, storyId) => {
  if (!isUuid(storyId)) throw notFound();
  const story = await prisma.story.findUnique({ where: { id: storyId }, include: { audienceUsers: { select: { userId: true } } } });
  if (!story) throw notFound();
  const friendIds = await friendIdsOf(story.authorId);
  const ok = canViewStory({ story, viewerId: userId, friendIds, audienceUserIds: story.audienceUsers.map((a) => a.userId) });
  if (!ok) throw notFound();
  return story;
};

/** Used by attachment downloads: may this user fetch the media of this story? */
export const canViewStoryMedia = async (userId, storyId) => {
  try {
    await loadViewable(userId, storyId);
    return true;
  } catch {
    return false;
  }
};

export const recordView = async (userId, storyId) => {
  const story = await loadViewable(userId, storyId);
  if (story.authorId === userId) return;
  try {
    await prisma.storyView.create({ data: { storyId, viewerId: userId } });
  } catch (err) {
    if (err.code !== "P2002") throw err; // already counted
  }
};

const loadOwn = async (userId, storyId) => {
  if (!isUuid(storyId)) throw notFound();
  const story = await prisma.story.findUnique({ where: { id: storyId }, include: { attachment: { select: { id: true, storageKey: true } } } });
  if (!story || story.authorId !== userId) throw notFound();
  return story;
};

export const listViewers = async (userId, storyId) => {
  await loadOwn(userId, storyId);
  const views = await prisma.storyView.findMany({ where: { storyId }, orderBy: { viewedAt: "desc" }, include: { viewer: { select: AUTHOR_SELECT } }, take: 500 });
  return views.map((v) => ({ ...v.viewer, viewedAt: v.viewedAt }));
};

export const viewCounts = async (userId) => {
  const stories = await prisma.story.findMany({ where: { authorId: userId, expiresAt: { gt: new Date() } }, select: { id: true, _count: { select: { views: true } } } });
  return Object.fromEntries(stories.map((s) => [s.id, s._count.views]));
};

export const deleteStory = async (userId, storyId) => {
  const story = await loadOwn(userId, storyId);
  await prisma.attachment.deleteMany({ where: { id: story.attachment.id } }); // cascades the story, views and audience
  await getStorage().delete(story.attachment.storageKey).catch((err) => console.error("[STORY] file delete failed:", err.message));
};

/** Removes stories older than 24 hours together with their media. */
export const sweepExpiredStories = async (now = new Date()) => {
  const rows = await prisma.story.findMany({ where: { expiresAt: { lte: now } }, select: { attachment: { select: { id: true, storageKey: true } } }, take: 100 });
  if (rows.length === 0) return 0;
  await prisma.attachment.deleteMany({ where: { id: { in: rows.map((r) => r.attachment.id) } } });
  const storage = getStorage();
  await Promise.all(rows.map((r) => storage.delete(r.attachment.storageKey).catch(() => {})));
  return rows.length;
};
