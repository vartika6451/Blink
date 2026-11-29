// routes/auth.js
import express from "express";
import {
  registerUser,
  loginUser,
  logoutUser,
  getCurrentUser,
  googleAuthUser,
  refreshSession,
  logoutEverywhere,
  getSessions,
  deleteSession,
} from "../controllers/authController.js";
import { protect, requireTrustedClient } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  // Per IP and per email so one attacker cannot lock out everybody and one email cannot be hammered from many IPs cheaply.
  keyFn: (req) => `${req.ip}|${String(req.body?.email || "").toLowerCase().slice(0, 254)}`,
  message: "Too many login attempts. Try again in a few minutes.",
});
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: "Too many sign-ups from this address. Try again later.",
});
const googleLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });

router.post("/register", registerLimiter, registerUser);
router.post("/login", loginLimiter, loginUser);
router.post("/google", googleLimiter, googleAuthUser);
const refreshLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120 });

router.post("/refresh", refreshLimiter, requireTrustedClient, refreshSession);
router.post("/logout", requireTrustedClient, logoutUser);
router.post("/logout-all", protect, logoutEverywhere);
router.get("/sessions", protect, getSessions);
router.delete("/sessions/:id", protect, deleteSession);
router.get("/me", protect, getCurrentUser);

export default router;
