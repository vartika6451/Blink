// routes/friends.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import {
  getFriends,
  getRequests,
  createRequest,
  acceptRequest,
  declineRequest,
  cancelRequest,
  deleteFriend,
  getBlocked,
  createBlock,
  deleteBlock,
} from "../controllers/friendController.js";

const router = express.Router();
router.use(protect);

const requestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyFn: (req) => req.user.id,
  message: "You have sent too many friend requests. Try again later.",
});

router.get("/", getFriends);
router.get("/requests", getRequests);
router.post("/requests", requestLimiter, createRequest);
router.post("/requests/:requestId/accept", acceptRequest);
router.post("/requests/:requestId/decline", declineRequest);
router.delete("/requests/:requestId", cancelRequest);
router.get("/blocked", getBlocked);
router.post("/blocks", createBlock);
router.delete("/blocks/:userId", deleteBlock);
router.delete("/:userId", deleteFriend);

export default router;
