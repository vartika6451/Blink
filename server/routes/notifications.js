// routes/notifications.js
import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { list, count, read, readAll, getPreferences, putPreferences } from "../controllers/notificationController.js";

const router = express.Router();
router.use(protect);

router.get("/", list);
router.get("/unread-count", count);
router.post("/read-all", readAll);
router.get("/preferences", getPreferences);
router.put("/preferences", putPreferences);
router.post("/:id/read", read);

export default router;
