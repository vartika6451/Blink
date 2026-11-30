// services/pollService.js
import { prisma } from "../config/prisma.js";
import { isConversationMember, isUuid } from "./access.js";
import { assertDirectMessagingAllowed } from "./friendService.js";
import { createMessage } from "./messageService.js";
import { HttpError } from "../utils/validate.js";
import { serializePoll } from "../utils/messageFormat.js";
import { validatePollInput, validateVote, pollQuestionText } from "../utils/pollRules.js";

const notFound = () => new HttpError(404, "Poll not found");
const POLL_INCLUDE = { options: { orderBy: { position: "asc" }, include: { votes: { select: { userId: true } } } } };

/** Creates a chat message that carries a poll. */
export const createPoll = async (userId, { conversationId, clientId = null, ...input }) => {
  const poll = validatePollInput(input);
  if (!(await isConversationMember(userId, conversationId))) throw new HttpError(404, "Conversation not found");
  await assertDirectMessagingAllowed(userId, conversationId);
  return createMessage({ senderId: userId, conversationId, text: pollQuestionText(poll.question), clientId, poll });
};

const loadPollForMember = async (userId, pollId) => {
  if (!isUuid(pollId)) throw notFound();
  const poll = await prisma.poll.findUnique({ where: { id: pollId }, include: { ...POLL_INCLUDE, message: { select: { id: true, senderId: true, conversationId: true, deletedAt: true } } } });
  if (!poll || poll.message.deletedAt || !(await isConversationMember(userId, poll.message.conversationId))) throw notFound();
  return poll;
};

const view = (poll) => ({ conversationId: poll.message.conversationId, messageId: poll.message.id, poll: serializePoll(poll) });

/** Replaces the caller's choices. An empty list withdraws their vote. */
export const vote = async (userId, pollId, optionIds) => {
  const poll = await loadPollForMember(userId, pollId);
  if (poll.closedAt) throw new HttpError(409, "This poll is closed");
  const chosen = validateVote(optionIds, { multiple: poll.multiple, validOptionIds: poll.options.map((o) => o.id) });

  await prisma.$transaction(async (tx) => {
    await tx.pollVote.deleteMany({ where: { userId, optionId: { in: poll.options.map((o) => o.id) } } });
    if (chosen.length) await tx.pollVote.createMany({ data: chosen.map((optionId) => ({ optionId, userId })), skipDuplicates: true });
  });

  const fresh = await prisma.poll.findUnique({ where: { id: pollId }, include: { ...POLL_INCLUDE, message: { select: { id: true, conversationId: true } } } });
  return view(fresh);
};

/** Only the person who created the poll can close it. */
export const closePoll = async (userId, pollId) => {
  const poll = await loadPollForMember(userId, pollId);
  if (poll.message.senderId !== userId) throw new HttpError(403, "Only the person who created the poll can close it");
  if (!poll.closedAt) await prisma.poll.update({ where: { id: pollId }, data: { closedAt: new Date() } });
  const fresh = await prisma.poll.findUnique({ where: { id: pollId }, include: { ...POLL_INCLUDE, message: { select: { id: true, conversationId: true } } } });
  return view(fresh);
};
