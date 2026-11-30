import { uploadAttachment, removePending, issueDownloadUrl, resolveSignedFile } from "../services/attachmentService.js";
import { getStorage } from "../services/storage.js";
import { parseRange } from "../utils/fileTypes.js";
import { HttpError } from "../utils/validate.js";

const safeDecode = (value) => {
  try {
    return decodeURIComponent(String(value || ""));
  } catch {
    return "";
  }
};

export const upload = async (req, res, next) => {
  try {
    const attachment = await uploadAttachment(req.user.id, {
      buffer: req.body,
      originalName: safeDecode(req.headers["x-file-name"]),
      voice: req.headers["x-upload-kind"] === "voice",
    });
    res.status(201).json({ success: true, attachment });
  } catch (err) {
    next(err);
  }
};

export const removeUpload = async (req, res, next) => {
  try {
    await removePending(req.user.id, req.params.id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

export const downloadUrl = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    res.json({ success: true, ...(await issueDownloadUrl(req.user.id, req.params.id, { baseUrl })) });
  } catch (err) {
    next(err);
  }
};

/** Serves a file for a valid signed link (local storage driver only). No bearer token: <img> and <video> cannot send one. */
export const serveFile = async (req, res, next) => {
  try {
    const storage = getStorage();
    if (storage.name !== "local") throw new HttpError(404, "File not found");
    const { attachment, disposition } = await resolveSignedFile(req.params.id, req.query.exp, req.query.sig);

    let stat;
    try {
      stat = await storage.stat(attachment.storageKey);
    } catch {
      throw new HttpError(404, "File not found");
    }

    const range = parseRange(req.headers.range, stat.size);
    if (range === "invalid") {
      res.set("Content-Range", `bytes */${stat.size}`);
      return res.status(416).end();
    }

    res.set({
      "Content-Type": attachment.mime, // from the detected type, never from the client
      "Content-Disposition": disposition,
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cross-Origin-Resource-Policy": "cross-origin", // the frontend is on another origin
      "Cache-Control": "private, max-age=300",
    });
    if (range) {
      res.status(206).set({ "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`, "Content-Length": String(range.end - range.start + 1) });
    } else {
      res.set("Content-Length", String(stat.size));
    }

    const stream = storage.createReadStream(attachment.storageKey, range || undefined);
    stream.on("error", () => res.destroy());
    return stream.pipe(res);
  } catch (err) {
    return next(err);
  }
};
