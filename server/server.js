import express from "express";
import http from "http";
import cors from "cors";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { prisma } from "./config/prisma.js";
import { initSocket } from "./socket/socketHandler.js";
import { initScheduler } from "./utils/scheduler.js";
import { securityHeaders } from "./middleware/securityHeaders.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import chatRoutes from "./routes/chat.js";
import cardRoutes from "./routes/cards.js";
import friendRoutes from "./routes/friends.js";
import notificationRoutes from "./routes/notifications.js";
import aiRoutes from "./routes/ai.js";
import groupRoutes from "./routes/groups.js";
import callRoutes from "./routes/calls.js";
import uploadRoutes from "./routes/uploads.js";
import settingsRoutes from "./routes/settings.js";
import storyRoutes from "./routes/stories.js";
import { serveFile } from "./controllers/uploadController.js";

const app = express();
const server = http.createServer(app);

app.disable("x-powered-by");
// Needed so rate limiting sees the client IP behind a proxy. Set TRUST_PROXY=1 on Render/Railway/Fly.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);

app.use(securityHeaders);
app.use(
  cors({
    origin: (origin, cb) => {
      // Requests without an Origin header (curl, server-to-server) are not browser CORS requests.
      if (!origin || env.allowedOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-File-Name", "X-Upload-Kind"],
    credentials: true, // the refresh cookie
    maxAge: 600,
  })
);
// Profile updates may carry a small base64 avatar; this must be registered before the global parser.
app.use("/api/users/profile", express.json({ limit: "2mb" }));
// Small default body limit. Routes that need more (profile image) raise it explicitly.
app.use(express.json({ limit: "100kb" }));

// Health checks (no auth, no sensitive data)
app.get("/healthz", (req, res) => res.status(200).json({ status: "ok" }));
app.get("/readyz", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: "ready" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/cards", cardRoutes);
app.use("/api/friends", friendRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/calls", callRoutes);
app.use("/api/attachments", uploadRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/stories", storyRoutes);
// Signed, short-lived file links (local storage driver).
app.get("/files/:id", serveFile);

app.get("/", (req, res) => {
  res.status(200).json({ message: "Welcome to the Blink API", status: "online" });
});

app.use((req, res) => {
  res.status(404).json({ success: false, message: "Not found" });
});

// Error handler: never leaks stack traces to clients.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Request body too large" });
  }
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "Malformed JSON" });
  }
  if (err.status && err.status < 500) {
    return res.status(err.status).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) });
  }
  console.error("[SERVER ERROR]", env.isProduction ? err.message : err.stack);
  return res.status(500).json({ success: false, message: "Internal server error" });
});

const wss = initSocket(server);

await connectDB();
const stopScheduler = initScheduler();

server.listen(env.port, () => {
  console.log(`Server running in ${env.isProduction ? "production" : "development"} mode on port ${env.port}`);
});

// Graceful shutdown
let shuttingDown = false;
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  stopScheduler?.();
  wss.clients.forEach((ws) => ws.close(1001, "Server shutting down"));
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
