// services/aiService.js
// AI assistant. Text only leaves the server when the requester (and, for anything that includes
// other people's messages, every other human member) has explicitly opted in.
import { prisma } from "../config/prisma.js";
import { generateText, isGeminiConfigured } from "../utils/gemini.js";
import { isConversationMember } from "./access.js";
import { isBotUser } from "../utils/bots.js";
import { HttpError, ValidationError, isUuid, requireString } from "../utils/validate.js";
import {
  FEATURES,
  MAX_DRAFT_CHARS,
  validateFeature,
  effectiveScope,
  checkConsent,
  buildTranscript,
  wrapConversation,
  wrapDraft,
  parseSuggestions,
  validateLanguage,
} from "../utils/aiPrompts.js";

export const getAiSettings = async (userId) => {
  const settings = await prisma.userSettings.findUnique({ where: { userId } });
  return { aiConsent: Boolean(settings?.aiConsent), aiConsentAt: settings?.aiConsentAt || null, configured: isGeminiConfigured() };
};

export const setAiConsent = async (userId, consent) => {
  if (typeof consent !== "boolean") throw new ValidationError("aiConsent must be true or false");
  await prisma.userSettings.upsert({
    where: { userId },
    create: { userId, aiConsent: consent, aiConsentAt: consent ? new Date() : null },
    update: { aiConsent: consent, aiConsentAt: consent ? new Date() : null },
  });
  return getAiSettings(userId);
};

const loadContext = async (userId, scope, feature, body) => {
  let conversationId = body.conversationId;
  let target = null;

  if (scope === "message") {
    if (!isUuid(body.messageId)) throw new HttpError(404, "Message not found");
    target = await prisma.message.findUnique({ where: { id: body.messageId }, include: { sender: { select: { name: true } } } });
    if (!target || target.deletedAt) throw new HttpError(404, "Message not found");
    conversationId = target.conversationId;
  }

  if (!(await isConversationMember(userId, conversationId))) throw new HttpError(404, "Conversation not found");
  return { conversationId, target };
};

const otherHumansConsent = async (userId, conversationId) => {
  const members = await prisma.conversationParticipant.findMany({
    where: { conversationId },
    include: { user: { select: { id: true, username: true, email: true } } },
  });
  const humanIds = members.filter((m) => m.userId !== userId && !isBotUser(m.user)).map((m) => m.userId);
  if (humanIds.length === 0) return [];
  const rows = await prisma.userSettings.findMany({ where: { userId: { in: humanIds } }, select: { userId: true, aiConsent: true } });
  const byId = new Map(rows.map((r) => [r.userId, r.aiConsent === true]));
  return humanIds.map((id) => byId.get(id) === true);
};

/**
 * @param {{id: string}} user the authenticated requester
 * @param {{feature: string, conversationId?: string, messageId?: string, text?: string, language?: string}} body
 */
export const assist = async (user, body = {}) => {
  const feature = validateFeature(body.feature);
  const cfg = FEATURES[feature];
  const scope = effectiveScope(feature, body);

  if (!isGeminiConfigured()) throw new HttpError(503, "The AI assistant is not configured on this server.");

  const settings = await prisma.userSettings.findUnique({ where: { userId: user.id } });
  const requesterConsent = settings?.aiConsent === true;

  // Cheap check first so a user without consent learns nothing about the conversation.
  let content;
  const request = feature === "translate" ? `Translate to ${validateLanguage(body.language)}` : "";

  if (scope === "draft") {
    const text = requireString(body.text, "Text", { max: MAX_DRAFT_CHARS });
    const consent = checkConsent("draft", requesterConsent);
    if (!consent.allowed) throw new HttpError(403, consent.reason);
    content = wrapDraft(text, request);
  } else {
    if (!requesterConsent) throw new HttpError(403, checkConsent(scope, false).reason);
    const { conversationId, target } = await loadContext(user.id, scope, feature, body);
    const consent = checkConsent(scope, requesterConsent, await otherHumansConsent(user.id, conversationId));
    if (!consent.allowed) throw new HttpError(403, consent.reason);

    if (feature === "translate") {
      content = wrapDraft(target.text.slice(0, MAX_DRAFT_CHARS), request);
    } else {
      const take = scope === "message" ? 10 : feature === "suggest_replies" ? 15 : 100;
      const rows = await prisma.message.findMany({
        where: { conversationId, ...(target ? { createdAt: { lte: target.createdAt } } : {}) },
        orderBy: { createdAt: "desc" },
        take,
        include: { sender: { select: { name: true } } },
      });
      const transcript = buildTranscript(rows.reverse());
      if (!transcript) throw new ValidationError("There are no messages to work with yet");
      content = wrapConversation(transcript, request);
    }
  }

  let output;
  try {
    output = await generateText(cfg.system, content, { json: Boolean(cfg.json), maxOutputTokens: cfg.tokens, timeoutMs: 15000 });
  } catch (err) {
    console.error("[AI] request failed:", err.message); // never log the content
    throw new HttpError(502, "The AI service is unavailable right now. Try again later.");
  }
  if (!output) throw new HttpError(502, "The AI service returned no answer.");

  if (feature === "suggest_replies") {
    const suggestions = parseSuggestions(output);
    if (suggestions.length === 0) throw new HttpError(502, "The AI service returned no usable suggestions.");
    return { feature, ai: true, suggestions };
  }
  return { feature, ai: true, text: output.slice(0, 4000) };
};
