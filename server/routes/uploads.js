// routes/uploads.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { MAX_UPLOAD_BYTES } from "../utils/fileTypes.js";
import { upload, removeUpload, downloadUrl } from "../controllers/uploadController.js";

const router = express.Router();
router.use(protect);

const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 60, keyFn: (r) => r.user.id, message: "Upload limit reached. Try again later." });

// Reject oversized uploads from the declared length before reading any of the body.
const rejectTooLarge = (req, res, next) => {
  if (Number(req.headers["content-length"]) > MAX_UPLOAD_BYTES) {
    return res.status(413).json({ success: false, message: "That file is too large." });
  }
  return next();
};

// The body is the raw file. Type, size and name are checked on the server, never trusted from headers.
router.post("/", uploadLimiter, rejectTooLarge, express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), upload);
router.delete("/:id", removeUpload);
router.get("/:id/url", rateLimit({ windowMs: 60 * 1000, max: 300, keyFn: (r) => r.user.id }), downloadUrl);

export default router;
