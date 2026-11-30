// routes/settings.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { getPrivacy, updatePrivacy } from "../services/privacyService.js";

const router = express.Router();
router.use(protect);

router.get("/privacy", async (req, res, next) => {
  try {
    res.json({ success: true, privacy: await getPrivacy(req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.put("/privacy", async (req, res, next) => {
  try {
    res.json({ success: true, privacy: await updatePrivacy(req.user.id, req.body?.privacy) });
  } catch (err) {
    next(err);
  }
});

export default router;
