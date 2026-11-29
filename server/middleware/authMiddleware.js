// middleware/authMiddleware.js
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";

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
    const user = await prisma.user.findUnique({ where: { id: String(decoded.id) }, select: USER_SELECT });
    if (!user) {
      return res.status(401).json({ success: false, message: "Not authorized, user not found" });
    }
    req.user = user;
    return next();
  } catch (error) {
    // JWT errors are client errors; anything else (database down) must not be reported as bad credentials.
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError" || error.name === "NotBeforeError") {
      return res.status(401).json({ success: false, message: "Not authorized, token failed" });
    }
    return next(error);
  }
};
