// routes/groups.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { create, get, update, add, remove, leave, role, transfer } from "../controllers/groupController.js";

const router = express.Router();
router.use(protect);

const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, keyFn: (r) => r.user.id, message: "You created too many groups. Try again later." });

router.post("/", createLimiter, create);
router.get("/:id", get);
router.patch("/:id", update);
router.post("/:id/members", add);
router.delete("/:id/members/:userId", remove);
router.put("/:id/members/:userId/role", role);
router.post("/:id/leave", leave);
router.post("/:id/transfer", transfer);

export default router;
