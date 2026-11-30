// services/privacyService.js
import { prisma } from "../config/prisma.js";
import { resolvePrivacy, validatePrivacyUpdate } from "../utils/privacy.js";

export const getPrivacy = async (userId) => {
  const row = await prisma.userSettings.findUnique({ where: { userId } });
  return resolvePrivacy(row);
};

export const updatePrivacy = async (userId, input) => {
  const changes = validatePrivacyUpdate(input);
  await prisma.userSettings.upsert({ where: { userId }, create: { userId, ...changes }, update: changes });
  return getPrivacy(userId);
};

/** Privacy settings for several users at once, as Map<userId, settings>. */
export const getPrivacyMap = async (userIds) => {
  const unique = [...new Set(userIds)];
  const rows = unique.length ? await prisma.userSettings.findMany({ where: { userId: { in: unique } } }) : [];
  const byId = new Map(rows.map((r) => [r.userId, r]));
  return new Map(unique.map((id) => [id, resolvePrivacy(byId.get(id))]));
};
