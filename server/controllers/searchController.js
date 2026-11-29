import { searchMessages } from "../services/searchService.js";

export const search = async (req, res, next) => {
  try {
    const result = await searchMessages(req.user.id, {
      q: req.query.q,
      conversationId: req.query.conversationId,
      cursor: req.query.cursor,
      limit: req.query.limit,
      tzOffset: req.query.tz,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
