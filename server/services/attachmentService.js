// services/attachmentService.js
// Uploads, authorization and delivery of message attachments.
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { getStorage } from "./storage.js";
import { isConversationMember } from "./access.js";
import { canViewStoryMedia } from "./storyService.js";
import { HttpError, ValidationError, isUuid } from "../utils/validate.js";
import { detectFileType, assertWithinLimit, newStorageKey, sanitizeDisplayName, contentDisposition } from "../utils/fileTypes.js";
import { signFileToken, verifyFileToken } from "../utils/signing.js";
import { scanBuffer } from "../utils/clamav.js";
import { clampLimit, decodeCursor, encodeCursor } from "../utils/messageFormat.js";

const LINK_TTL_SECONDS = 300;
const MAX_PENDING_PER_USER = 20;
const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

export const publicAttachment = (a) => ({ id: a.id, kind: a.kind, mime: a.mime, size: a.size, name: a.originalName });

const notFound = () => new HttpError(404, "File not found");

const scanIfConfigured = async (buffer) => {
  const { host, port } = env.storage.clamav;
  if (!host) return;
  let result;
  try {
    result = await scanBuffer(buffer, { host, port });
  } catch (err) {
    // Fail closed: if a scanner is configured, nothing is stored without a clean verdict.
    console.error("[UPLOAD] virus scanner unavailable:", err.message);
    throw new HttpError(503, "Files can't be checked right now. Please try again later.");
  }
  if (!result.clean) throw new HttpError(422, "This file was blocked because it may contain a virus.");
};

export const uploadAttachment = async (userId, { buffer, originalName, voice = false }) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new ValidationError("No file was received");

  const type = detectFileType(buffer, { audioHint: voice });
  if (!type) throw new ValidationError("This file type is not allowed. You can send images, videos, audio and PDF files.");
  assertWithinLimit(type.kind, buffer.length);

  const pending = await prisma.attachment.count({ where: { uploaderId: userId, messageId: null, story: { is: null } } });
  if (pending >= MAX_PENDING_PER_USER) throw new HttpError(429, "Send or remove your pending attachments before uploading more.");

  await scanIfConfigured(buffer);

  const storage = getStorage();
  const storageKey = newStorageKey(type.ext);
  await storage.put(storageKey, buffer, type.mime);
  try {
    const row = await prisma.attachment.create({
      data: { uploaderId: userId, storageKey, kind: type.kind, mime: type.mime, size: buffer.length, originalName: sanitizeDisplayName(originalName, type.ext) },
    });
    return publicAttachment(row);
  } catch (err) {
    await storage.delete(storageKey).catch(() => {}); // do not leave an unreachable file behind
    throw err;
  }
};

/** An attachment is visible to its uploader until it is sent, then to members of the message's conversation. */
const loadAuthorized = async (userId, attachmentId) => {
  if (!isUuid(attachmentId)) throw notFound();
  const row = await prisma.attachment.findUnique({ where: { id: attachmentId }, include: { message: { select: { conversationId: true, deletedAt: true } }, story: { select: { id: true } } } });
  if (!row) throw notFound();
  if (row.story) {
    // Story media follows the story's audience and 24 hour lifetime.
    if (!(await canViewStoryMedia(userId, row.story.id))) throw notFound();
  } else if (!row.message) {
    if (row.uploaderId !== userId) throw notFound();
  } else if (row.message.deletedAt || !(await isConversationMember(userId, row.message.conversationId))) {
    throw notFound();
  }
  return row;
};

const dispositionFor = (a) => (a.kind === "DOCUMENT" ? "attachment" : "inline");

export const issueDownloadUrl = async (userId, attachmentId, { baseUrl }) => {
  const a = await loadAuthorized(userId, attachmentId);
  const storage = getStorage();
  const expiresAt = Date.now() + LINK_TTL_SECONDS * 1000;
  const disposition = contentDisposition(dispositionFor(a), a.originalName);

  const url =
    storage.name === "s3"
      ? storage.signedUrl(a.storageKey, { mime: a.mime, disposition, expiresSeconds: LINK_TTL_SECONDS })
      : `${env.storage.publicApiUrl || baseUrl}/files/${a.id}?exp=${expiresAt}&sig=${signFileToken(env.jwtSecret, a.id, expiresAt)}`;
  return { url, expiresAt, ...publicAttachment(a) };
};

/** Resolves a signed local link to a file. Throws 404 for anything invalid, expired or unknown. */
export const resolveSignedFile = async (attachmentId, exp, sig) => {
  if (!isUuid(attachmentId) || !verifyFileToken(env.jwtSecret, attachmentId, exp, sig)) throw notFound();
  const a = await prisma.attachment.findUnique({ where: { id: attachmentId }, include: { message: { select: { deletedAt: true } } } });
  if (!a || a.message?.deletedAt) throw notFound();
  return { attachment: a, disposition: contentDisposition(dispositionFor(a), a.originalName) };
};

/** Marks uploads as part of a message. Runs inside the message transaction; all-or-nothing. */
export const attachToMessage = async (tx, userId, messageId, attachmentIds) => {
  if (attachmentIds.length === 0) return;
  const { count } = await tx.attachment.updateMany({
    where: { id: { in: attachmentIds }, uploaderId: userId, messageId: null },
    data: { messageId },
  });
  if (count !== attachmentIds.length) throw new ValidationError("One of the attachments is missing or was already sent");
};

export const deleteForMessage = async (messageId) => {
  const rows = await prisma.attachment.findMany({ where: { messageId }, select: { id: true, storageKey: true } });
  if (rows.length === 0) return;
  await prisma.attachment.deleteMany({ where: { messageId } });
  const storage = getStorage();
  await Promise.all(rows.map((r) => storage.delete(r.storageKey).catch((err) => console.error("[UPLOAD] delete failed:", err.message))));
};

export const removePending = async (userId, attachmentId) => {
  if (!isUuid(attachmentId)) throw notFound();
  const row = await prisma.attachment.findFirst({ where: { id: attachmentId, uploaderId: userId, messageId: null, story: { is: null } } });
  if (!row) throw notFound();
  await prisma.attachment.deleteMany({ where: { id: row.id, messageId: null } });
  await getStorage().delete(row.storageKey).catch(() => {});
};

/** Deletes uploads that were never attached to a message. */
export const cleanupOrphans = async (now = new Date()) => {
  const rows = await prisma.attachment.findMany({
    where: { messageId: null, story: { is: null }, createdAt: { lt: new Date(now.getTime() - ORPHAN_AGE_MS) } },
    select: { id: true, storageKey: true },
    take: 200,
  });
  if (rows.length === 0) return 0;
  await prisma.attachment.deleteMany({ where: { id: { in: rows.map((r) => r.id) }, messageId: null } });
  const storage = getStorage();
  await Promise.all(rows.map((r) => storage.delete(r.storageKey).catch(() => {})));
  return rows.length;
};

/** Shared media of a conversation. The route guard has already confirmed membership. */
export const listMedia = async (conversationId, { kind, cursor, limit }) => {
  const take = clampLimit(limit);
  const after = decodeCursor(cursor);
  const rows = await prisma.attachment.findMany({
    where: {
      message: { conversationId, deletedAt: null },
      ...(kind ? { kind } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return { media: page.map(publicAttachment), nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null };
};
