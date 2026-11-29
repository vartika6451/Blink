// routes/ai.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { status, updateSettings, runAssist } from "../controllers/aiController.js";

const router = express.Router();
router.use(protect);

const byUser = (req) => req.user.id;
// Cost control: 6 requests a minute and 40 an hour per user (in memory; Redis-backed in Stage 8).
const burst = rateLimit({ windowMs: 60 * 1000, max: 6, keyFn: byUser, message: "Slow down: too many AI requests." });
const hourly = rateLimit({ windowMs: 60 * 60 * 1000, max: 40, keyFn: byUser, message: "AI request limit reached for this hour." });

router.get("/status", status);
router.put("/settings", updateSettings);
router.post("/assist", burst, hourly, runAssist);

export default router;
