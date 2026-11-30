// utils/storyRules.js
import { ValidationError, isUuid } from "./validate.js";

export const STORY_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_STORIES = 30;
export const MAX_AUDIENCE = 200;

export const storyExpiry = (now = new Date()) => new Date(now.getTime() + STORY_TTL_MS);

/** @returns {{attachmentId: string, caption: string|null, audience: "FRIENDS"|"SELECTED", userIds: string[]}} */
export const validateStoryInput = (input) => {
  if (!input || typeof input !== "object") throw new ValidationError("Story details are required");
  if (!isUuid(input.attachmentId)) throw new ValidationError("Upload a photo or video first");

  let caption = null;
  if (input.caption !== undefined && input.caption !== null) {
    if (typeof input.caption !== "string" || input.caption.length > 200) throw new ValidationError("The caption must be at most 200 characters");
    caption = input.caption.replace(/\s+/g, " ").trim() || null;
  }

  const audience = input.audience === undefined ? "FRIENDS" : input.audience;
  if (audience !== "FRIENDS" && audience !== "SELECTED") throw new ValidationError("audience must be FRIENDS or SELECTED");

  let userIds = [];
  if (audience === "SELECTED") {
    if (!Array.isArray(input.userIds) || input.userIds.length === 0 || input.userIds.length > MAX_AUDIENCE || !input.userIds.every(isUuid)) {
      throw new ValidationError("Choose at least one friend to share with");
    }
    userIds = [...new Set(input.userIds)];
  }
  return { attachmentId: input.attachmentId, caption, audience, userIds };
};

/** Whether `viewerId` may see a story. `friendIds` are the author's friends (a Set). */
export const canViewStory = ({ story, viewerId, friendIds, audienceUserIds = [], now = new Date() }) => {
  if (story.authorId === viewerId) return true;
  if (story.expiresAt <= now) return false;
  if (!friendIds.has(viewerId)) return false;
  return story.audience === "FRIENDS" || audienceUserIds.includes(viewerId);
};

/**
 * Groups visible stories by author for the feed. People with unseen stories come first,
 * then by their newest story. Your own row is always first.
 */
export const buildFeed = (stories, meId) => {
  const byAuthor = new Map();
  for (const s of stories) {
    if (!byAuthor.has(s.authorId)) byAuthor.set(s.authorId, { author: s.author, stories: [] });
    byAuthor.get(s.authorId).stories.push(s);
  }
  const groups = [...byAuthor.values()].map((g) => {
    g.stories.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return { ...g, hasUnseen: g.stories.some((s) => !s.viewed), latest: g.stories[g.stories.length - 1].createdAt };
  });
  return groups.sort((a, b) => {
    if ((a.author.id === meId) !== (b.author.id === meId)) return a.author.id === meId ? -1 : 1;
    if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
    return new Date(b.latest) - new Date(a.latest);
  });
};
