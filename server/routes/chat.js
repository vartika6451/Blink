// routes/chat.js
import express from "express";
import {
  getConversations,
  getMessages,
  sendMessage,
  scheduleMessage,
  getScheduledMessages,
  deleteScheduledMessage,
  scheduleCall,
  getScheduledCalls,
  deleteScheduledCall,
  getConversationEmotion,
  updateMessage,
  removeMessage,
  reactToMessage,
  markRead,
  syncChanges,
  getConversationMedia,
  pinMessage,
  getPins,
  starMessage,
  getStarred,
  forward,
  setDisappearing,
  sendPoll,
  votePoll,
  endPoll,
} from "../controllers/chatController.js";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { requireMembership } from "../services/access.js";
import { search } from "../controllers/searchController.js";

const router = express.Router();

const byUser = (req) => req.user?.id || req.ip;
const messageLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, keyFn: byUser, message: "You are sending messages too quickly." });
const scheduleLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, keyFn: byUser });

router.use(protect);

const searchLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, keyFn: (req) => req.user.id, message: "Too many searches. Slow down." });

const member = requireMembership("params", "conversationId");

router.get("/conversations", getConversations);
router.get("/starred", getStarred);
router.get("/conversation/:conversationId/pins", member, getPins);
router.put("/conversation/:conversationId/disappearing", member, setDisappearing);
router.post("/message/:messageId/pin", pinMessage);
router.post("/message/:messageId/star", starMessage);
router.post("/message/:messageId/forward", rateLimit({ windowMs: 60 * 1000, max: 20, keyFn: byUser, message: "You are forwarding too quickly." }), forward);
router.get("/search", searchLimiter, search);
router.get("/messages/:conversationId", member, getMessages);
router.get("/conversation/:conversationId/emotion", member, getConversationEmotion);
router.get("/conversation/:conversationId/media", member, getConversationMedia);
router.post("/message", messageLimiter, sendMessage);
router.post("/poll", messageLimiter, sendPoll);
router.post("/poll/:pollId/vote", messageLimiter, votePoll);
router.post("/poll/:pollId/close", endPoll);
router.patch("/message/:messageId", messageLimiter, updateMessage);
router.delete("/message/:messageId", messageLimiter, removeMessage);
router.post("/message/:messageId/reactions", messageLimiter, reactToMessage);
router.post("/conversation/:conversationId/read", member, markRead);
router.get("/sync", syncChanges);

// Scheduled messages (ownership is enforced inside the handlers)
router.post("/scheduled-messages", scheduleLimiter, scheduleMessage);
router.get("/scheduled-messages/:conversationId", member, getScheduledMessages);
router.delete("/scheduled-messages/:id", deleteScheduledMessage);

// Scheduled calls
router.post("/scheduled-calls", scheduleLimiter, scheduleCall);
router.get("/scheduled-calls/:conversationId", member, getScheduledCalls);
router.delete("/scheduled-calls/:id", deleteScheduledCall);

export default router;
