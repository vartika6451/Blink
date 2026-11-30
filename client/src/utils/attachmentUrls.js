import api from "./api";

// Signed file links expire after 5 minutes, so they are cached briefly and requested on demand.
const cache = new Map(); // id -> { url, expiresAt }
const inFlight = new Map();

export const getAttachmentUrl = async (id) => {
  const hit = cache.get(id);
  if (hit && hit.expiresAt - Date.now() > 30_000) return hit.url;
  if (!inFlight.has(id)) {
    inFlight.set(
      id,
      api
        .get(`/attachments/${id}/url`)
        .then((res) => {
          cache.set(id, { url: res.data.url, expiresAt: res.data.expiresAt });
          return res.data.url;
        })
        .finally(() => inFlight.delete(id))
    );
  }
  return inFlight.get(id);
};

export const formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
