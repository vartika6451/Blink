// routes/stories.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { createStory, listFeed, recordView, listViewers, viewCounts, deleteStory } from "../services/storyService.js";

const router = express.Router();
router.use(protect);

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

router.post("/", rateLimit({ windowMs: 60 * 60 * 1000, max: 40, keyFn: (r) => r.user.id, message: "You posted too many stories. Try again later." }), wrap(async (req, res) => {
  res.status(201).json({ success: true, story: await createStory(req.user.id, req.body) });
}));

router.get("/", wrap(async (req, res) => {
  res.json({ success: true, feed: await listFeed(req.user.id), viewCounts: await viewCounts(req.user.id) });
}));

router.post("/:id/view", wrap(async (req, res) => {
  await recordView(req.user.id, req.params.id);
  res.json({ success: true });
}));

router.get("/:id/viewers", wrap(async (req, res) => {
  res.json({ success: true, viewers: await listViewers(req.user.id, req.params.id) });
}));

router.delete("/:id", wrap(async (req, res) => {
  await deleteStory(req.user.id, req.params.id);
  res.json({ success: true });
}));

export default router;
