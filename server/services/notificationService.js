// services/notificationService.js
import { prisma } from "../config/prisma.js";
import { sendMessageToUser } from "../socket/registry.js";
import { HttpError, isUuid } from "../utils/validate.js";
import { clampLimit, decodeCursor, encodeCursor } from "../utils/messageFormat.js";
import { isTypeEnabled, resolvePrefs, validatePrefs, NOTIFICATION_TYPES } from "../utils/notificationPrefs.js";

const serialize = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data,
  read: Boolean(n.readAt),
  createdAt: n.createdAt,
});

export const getPrefs = async (userId) => {
  const settings = await prisma.userSettings.findUnique({ where: { userId } });
  return resolvePrefs(settings?.notificationPrefs);
};

export const updatePrefs = async (userId, input) => {
  const changes = validatePrefs(input);
  const settings = await prisma.userSettings.findUnique({ where: { userId } });
  const merged = { ...(settings?.notificationPrefs || {}), ...changes };
  await prisma.userSettings.upsert({
    where: { userId },
    create: { userId, notificationPrefs: merged },
    update: { notificationPrefs: merged },
  });
  return resolvePrefs(merged);
};

/**
 * Creates a notification unless the user turned that type off, and pushes it to their open sockets.
 * Never throws: a failed notification must not break the action that triggered it.
 * @returns {Promise<object|null>}
 */
export const notify = async (userId, type, { title, body = null, data = null }) => {
  try {
    if (!NOTIFICATION_TYPES.includes(type)) return null;
    const settings = await prisma.userSettings.findUnique({ where: { userId } });
    if (!isTypeEnabled(settings?.notificationPrefs, type)) return null;

    const row = await prisma.notification.create({
      data: { userId, type, title: String(title).slice(0, 140), body: body ? String(body).slice(0, 280) : null, data },
    });
    const payload = serialize(row);
    sendMessageToUser(userId, { type: "NOTIFICATION", payload });
    return payload;
  } catch (err) {
    console.error("[NOTIFY] failed:", err.message);
    return null;
  }
};

export const listNotifications = async (userId, { cursor, limit, unreadOnly = false } = {}) => {
  const take = clampLimit(limit);
  const after = decodeCursor(cursor);
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      ...(unreadOnly ? { readAt: null } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return { notifications: page.map(serialize), nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null };
};

export const unreadCount = (userId) => prisma.notification.count({ where: { userId, readAt: null } });

export const markRead = async (userId, id) => {
  if (!isUuid(id)) throw new HttpError(404, "Notification not found");
  const { count } = await prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
  if (count === 0) {
    // Already read is fine; someone else's or missing is not.
    const exists = await prisma.notification.findFirst({ where: { id, userId }, select: { id: true } });
    if (!exists) throw new HttpError(404, "Notification not found");
  }
};

export const markAllRead = async (userId) => {
  const { count } = await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  return count;
};
