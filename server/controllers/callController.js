import { getIceServers, listHistory } from "../services/callService.js";

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

export const iceServers = wrap(async (req, res) => {
  res.set("Cache-Control", "no-store"); // credentials are per user and short-lived
  res.json({ success: true, ...getIceServers(req.user.id) });
});

export const history = wrap(async (req, res) => {
  res.json({ success: true, ...(await listHistory(req.user.id, { cursor: req.query.cursor, limit: req.query.limit })) });
});
