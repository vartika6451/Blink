// Unsent message drafts, kept in this browser only (never sent to the server).
// They are removed on logout, when sent, and after two weeks.
const PREFIX = "blink_draft:";
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const read = (conversationId) => {
  try {
    const raw = localStorage.getItem(PREFIX + conversationId);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (typeof draft.text !== "string" || Date.now() - draft.at > MAX_AGE_MS) {
      localStorage.removeItem(PREFIX + conversationId);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
};

export const loadDraft = (conversationId) => (conversationId ? read(conversationId)?.text || "" : "");

export const saveDraft = (conversationId, text) => {
  if (!conversationId) return;
  try {
    if (text && text.trim()) localStorage.setItem(PREFIX + conversationId, JSON.stringify({ text: text.slice(0, 4000), at: Date.now() }));
    else localStorage.removeItem(PREFIX + conversationId);
  } catch {
    /* storage full or unavailable: drafts are a convenience only */
  }
};

export const clearAllDrafts = () => {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
};
