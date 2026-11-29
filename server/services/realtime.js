// services/realtime.js
// Fan-out of events to every connected member of a conversation.
// Single-process today; Stage 8 swaps the registry for a Redis pub/sub adapter without touching callers.
import { getConversationMemberIds } from "./access.js";
import { sendMessageToUser } from "../socket/registry.js";

export const broadcastToConversation = async (conversationId, payload, { exceptUserId } = {}) => {
  const memberIds = await getConversationMemberIds(conversationId);
  for (const id of memberIds) {
    if (id !== exceptUserId) sendMessageToUser(id, payload);
  }
};
