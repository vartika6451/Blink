// middleware/authMiddleware.js
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { getActiveSession } from "../services/sessionService.js";

const USER_SELECT = {
  id: true,
  name: true,
  username: true,
  email: true,
  bio: true,
  profileImage: true,
};

export const verifyToken = (token) => jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });

export const protect = async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, message: "Not authorized, no token" });
  }

  try {
    const decoded = verifyToken(header.slice(7));
    // Tokens without a live session are rejected: this is what makes logout and revocation real.
    const session = await getActiveSession(decoded.sid);
    if (!session || session.userId !== String(decoded.id)) {
      return res.status(401).json({ success: false, message: "Not authorized, session ended" });
    }
    const user = await prisma.user.findUnique({ where: { id: String(decoded.id) }, select: USER_SELECT });
    if (!user) {
      return res.status(401).json({ success: false, message: "Not authorized, user not found" });
    }
    req.user = user;
    req.sessionId = session.id;
    return next();
  } catch (error) {
    // JWT errors are client errors; anything else (database down) must not be reported as bad credentials.
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError" || error.name === "NotBeforeError") {
      return res.status(401).json({ success: false, message: "Not authorized, token failed" });
    }
    return next(error);
  }
};

/**
 * Guard for endpoints authenticated by the refresh cookie. Browsers send cookies on cross-site requests
 * (SameSite=None in production), so require a custom header (forces a CORS preflight) and a trusted Origin.
 */
export const requireTrustedClient = (req, res, next) => {
  const origin = req.headers.origin;
  if (req.headers["x-requested-with"] !== "blink" || (origin && !env.allowedOrigins.includes(origin))) {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }
  return next();
};
