// services/searchService.js
// Message search. Results are restricted to conversations the caller belongs to, always.
import { prisma } from "../config/prisma.js";
import { HttpError, isUuid } from "../utils/validate.js";
import { parseSearchQuery } from "../utils/searchQuery.js";
import { clampLimit, decodeCursor, encodeCursor, serializeMessage } from "../utils/messageFormat.js";
import { isConversationMember } from "./access.js";
import { notExpired } from "../utils/disappearing.js";

export const buildSearchWhere = (userId, filters, { conversationId, after } = {}) => {
  const and = [notExpired(), ...filters.keywords.map((k) => ({ text: { contains: k, mode: "insensitive" } }))];

  if (filters.fromName) {
    and.push({
      sender: {
        OR: [
          { name: { contains: filters.fromName, mode: "insensitive" } },
          { username: { contains: filters.fromName, mode: "insensitive" } },
        ],
      },
    });
  }
  if (after) {
    and.push({ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] });
  }

  return {
    deletedAt: null,
    // The membership condition is part of the query itself, not a post-filter.
    conversation: { participants: { some: { userId } }, ...(conversationId ? { id: conversationId } : {}) },
    ...(filters.fromMe ? { senderId: userId } : {}),
    ...(filters.dateFrom || filters.dateTo
      ? { createdAt: { ...(filters.dateFrom ? { gte: filters.dateFrom } : {}), ...(filters.dateTo ? { lt: filters.dateTo } : {}) } }
      : {}),
    AND: and,
  };
};

export const searchMessages = async (userId, { q, conversationId, cursor, limit, tzOffset }) => {
  const filters = parseSearchQuery(q, new Date(), Number(tzOffset) || 0);

  if (conversationId !== undefined && conversationId !== "") {
    if (!isUuid(conversationId) || !(await isConversationMember(userId, conversationId))) throw new HttpError(404, "Conversation not found");
  }

  const take = clampLimit(limit);
  const after = decodeCursor(cursor);
  const rows = await prisma.message.findMany({
    where: buildSearchWhere(userId, filters, { conversationId: conversationId || undefined, after }),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    include: {
      sender: { select: { id: true, name: true, username: true } },
      conversation: {
        select: {
          id: true,
          type: true,
          title: true,
          participants: { where: { userId: { not: userId } }, take: 1, select: { user: { select: { name: true } } } },
        },
      },
    },
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return {
    query: { keywords: filters.keywords, description: filters.description },
    results: page.map((m) => ({
      message: serializeMessage(m),
      conversation: {
        id: m.conversation.id,
        isGroup: m.conversation.type === "GROUP",
        name: m.conversation.type === "GROUP" ? m.conversation.title || "Group" : m.conversation.participants[0]?.user?.name || "Chat",
      },
    })),
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
  };
};
