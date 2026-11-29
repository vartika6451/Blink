// socket/registry.js
// In-process connection registry. Replaced by a Redis-backed fan-out in Stage 8.

// userId -> Set<ws>. A user may be connected from several tabs and devices.
export const clients = new Map();

export const addClient = (userId, ws) => {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(ws);
};

export const removeClient = (userId, ws) => {
  const set = clients.get(userId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) clients.delete(userId);
};

export const sendJson = (ws, payload) => {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
};

/**
 * Sends a payload to every open socket of a user.
 * @returns {boolean} true when at least one socket received it
 */
export const sendMessageToUser = (userId, payload) => {
  const sockets = clients.get(userId);
  if (!sockets) return false;
  let delivered = false;
  for (const ws of sockets) {
    try {
      if (sendJson(ws, payload)) delivered = true;
    } catch (err) {
      console.error("[SOCKET] send failed:", err.message);
      removeClient(userId, ws);
    }
  }
  return delivered;
};

