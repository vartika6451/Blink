import {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
  getPrefs,
  updatePrefs,
} from "../services/notificationService.js";

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

export const list = wrap(async (req, res) => {
  const [page, unread] = await Promise.all([
    listNotifications(req.user.id, {
      cursor: req.query.cursor,
      limit: req.query.limit,
      unreadOnly: req.query.unread === "true",
    }),
    unreadCount(req.user.id),
  ]);
  res.json({ success: true, ...page, unreadCount: unread });
});

export const count = wrap(async (req, res) => {
  res.json({ success: true, unreadCount: await unreadCount(req.user.id) });
});

export const read = wrap(async (req, res) => {
  await markRead(req.user.id, req.params.id);
  res.json({ success: true });
});

export const readAll = wrap(async (req, res) => {
  res.json({ success: true, updated: await markAllRead(req.user.id) });
});

export const getPreferences = wrap(async (req, res) => {
  res.json({ success: true, preferences: await getPrefs(req.user.id) });
});

export const putPreferences = wrap(async (req, res) => {
  res.json({ success: true, preferences: await updatePrefs(req.user.id, req.body?.preferences) });
});
