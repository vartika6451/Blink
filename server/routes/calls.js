// routes/calls.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { iceServers, history } from "../controllers/callController.js";

const router = express.Router();
router.use(protect);

router.get("/ice-servers", rateLimit({ windowMs: 60 * 1000, max: 20, keyFn: (r) => r.user.id }), iceServers);
router.get("/history", history);

export default router;
