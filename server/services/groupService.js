// services/groupService.js
// Group conversations: creation, membership and roles. Every function re-checks the caller's role.
import { prisma } from "../config/prisma.js";
import { HttpError, isUuid } from "../utils/validate.js";
import { getRelationships } from "./friendService.js";
import { notify } from "./notificationService.js";
import { sendMessageToUser } from "../socket/registry.js";
import {
  MAX_GROUP_MEMBERS,
  MIN_GROUP_MEMBERS,
  canAddMembers,
  canChangeRoles,
  canEditGroup,
  canRemove,
  pickSuccessor,
  validateGroupTitle,
  validateGroupDescription,
  validateRole,
  uniqueIds,
} from "../utils/groupRules.js";

const USER_SELECT = { id: true, name: true, username: true, profileImage: true };
const notFound = () => new HttpError(404, "Group not found");

const emit = (type, conversationId, userIds, extra = {}) => {
  for (const id of userIds) sendMessageToUser(id, { type, payload: { conversationId, ...extra } });
};

/** Returns the caller's membership of a GROUP conversation, or throws 404 (also for direct chats and non-members). */
const requireMember = async (userId, conversationId, client = prisma) => {
  if (!isUuid(conversationId)) throw notFound();
  const row = await client.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId, conversationId } },
    include: { conversation: { select: { id: true, type: true } } },
  });
  if (!row || row.conversation.type !== "GROUP") throw notFound();
  return row;
};

const memberIdsOf = async (conversationId, client = prisma) =>
  (await client.conversationParticipant.findMany({ where: { conversationId }, select: { userId: true } })).map((m) => m.userId);

/** Everyone in `ids` must exist, be a friend of `me`, and not be me. */
const assertAddable = async (me, ids) => {
  if (ids.some((id) => !isUuid(id) || id === me)) throw new HttpError(400, "Invalid member list");
  const relationships = await getRelationships(me, ids);
  const notFriends = ids.filter((id) => relationships.get(id)?.relationship !== "friend");
  if (notFriends.length > 0) throw new HttpError(400, "You can only add people who are your friends");
};

export const createGroup = async (me, { title, description, memberIds }) => {
  const name = validateGroupTitle(title);
  const desc = validateGroupDescription(description);
  const others = uniqueIds(memberIds, "memberIds").filter((id) => id !== me);
  if (others.length + 1 < MIN_GROUP_MEMBERS) throw new HttpError(400, "A group needs at least 3 people including you");
  if (others.length + 1 > MAX_GROUP_MEMBERS) throw new HttpError(400, `A group can have at most ${MAX_GROUP_MEMBERS} people`);
  await assertAddable(me, others);

  const conversation = await prisma.conversation.create({
    data: {
      type: "GROUP",
      title: name,
      description: desc,
      createdById: me,
      participants: { create: [{ userId: me, role: "OWNER" }, ...others.map((userId) => ({ userId, role: "MEMBER" }))] },
    },
  });

  const creator = await prisma.user.findUnique({ where: { id: me }, select: { name: true } });
  await Promise.all(
    others.map((id) =>
      notify(id, "GROUP_ADDED", { title: `${creator?.name || "Someone"} added you to "${name}"`, data: { conversationId: conversation.id } })
    )
  );
  emit("GROUP_UPDATED", conversation.id, [me, ...others]);
  return conversation;
};

export const getGroup = async (me, conversationId) => {
  const mine = await requireMember(me, conversationId);
  const [conversation, members] = await Promise.all([
    prisma.conversation.findUnique({ where: { id: conversationId } }),
    prisma.conversationParticipant.findMany({
      where: { conversationId },
      include: { user: { select: USER_SELECT } },
      orderBy: { joinedAt: "asc" },
    }),
  ]);
  return {
    id: conversation.id,
    title: conversation.title,
    description: conversation.description,
    imageUrl: conversation.imageUrl,
    createdAt: conversation.createdAt,
    myRole: mine.role,
    members: members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.joinedAt })),
  };
};

export const updateGroup = async (me, conversationId, body = {}) => {
  const mine = await requireMember(me, conversationId);
  if (!canEditGroup(mine.role)) throw new HttpError(403, "Only group admins can edit the group");
  const data = {};
  if (body.title !== undefined) data.title = validateGroupTitle(body.title);
  if (body.description !== undefined) data.description = validateGroupDescription(body.description);
  if (Object.keys(data).length === 0) throw new HttpError(400, "Nothing to update");
  await prisma.conversation.update({ where: { id: conversationId }, data });
  emit("GROUP_UPDATED", conversationId, await memberIdsOf(conversationId));
};

export const addMembers = async (me, conversationId, userIds) => {
  const mine = await requireMember(me, conversationId);
  if (!canAddMembers(mine.role)) throw new HttpError(403, "Only group admins can add members");

  const requested = uniqueIds(userIds);
  const current = await memberIdsOf(conversationId);
  const toAdd = requested.filter((id) => !current.includes(id));
  if (toAdd.length === 0) return [];
  if (current.length + toAdd.length > MAX_GROUP_MEMBERS) throw new HttpError(400, `A group can have at most ${MAX_GROUP_MEMBERS} people`);
  await assertAddable(me, toAdd);

  await prisma.conversationParticipant.createMany({
    data: toAdd.map((userId) => ({ userId, conversationId, role: "MEMBER" })),
    skipDuplicates: true,
  });

  const [group, adder] = await Promise.all([
    prisma.conversation.findUnique({ where: { id: conversationId }, select: { title: true } }),
    prisma.user.findUnique({ where: { id: me }, select: { name: true } }),
  ]);
  await Promise.all(
    toAdd.map((id) =>
      notify(id, "GROUP_ADDED", { title: `${adder?.name || "Someone"} added you to "${group?.title}"`, data: { conversationId } })
    )
  );
  emit("GROUP_UPDATED", conversationId, [...current, ...toAdd]);
  return toAdd;
};

export const removeMember = async (me, conversationId, targetId) => {
  const mine = await requireMember(me, conversationId);
  if (!isUuid(targetId) || targetId === me) throw new HttpError(400, "Use leave to remove yourself");
  const target = await prisma.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId: targetId, conversationId } },
  });
  if (!target) throw new HttpError(404, "Member not found");
  if (!canRemove(mine.role, target.role)) throw new HttpError(403, "You can't remove this member");

  await prisma.conversationParticipant.delete({ where: { userId_conversationId: { userId: targetId, conversationId } } });
  emit("GROUP_REMOVED", conversationId, [targetId]);
  emit("GROUP_UPDATED", conversationId, await memberIdsOf(conversationId));
};

export const leaveGroup = async (me, conversationId) => {
  await requireMember(me, conversationId);

  const remaining = await prisma.$transaction(async (tx) => {
    const members = await tx.conversationParticipant.findMany({ where: { conversationId } });
    const mine = members.find((m) => m.userId === me);
    const others = members.filter((m) => m.userId !== me);

    if (others.length === 0) {
      await tx.conversation.delete({ where: { id: conversationId } }); // last person out removes the group and its messages
      return [];
    }
    if (mine.role === "OWNER") {
      const successor = pickSuccessor(members, me);
      await tx.conversationParticipant.update({ where: { id: successor.id }, data: { role: "OWNER" } });
    }
    await tx.conversationParticipant.delete({ where: { userId_conversationId: { userId: me, conversationId } } });
    return others.map((m) => m.userId);
  });

  emit("GROUP_REMOVED", conversationId, [me]);
  emit("GROUP_UPDATED", conversationId, remaining);
};

export const setMemberRole = async (me, conversationId, targetId, roleInput) => {
  const mine = await requireMember(me, conversationId);
  if (!canChangeRoles(mine.role)) throw new HttpError(403, "Only the group owner can change roles");
  const role = validateRole(roleInput);
  if (!isUuid(targetId) || targetId === me) throw new HttpError(400, "Invalid member");

  const { count } = await prisma.conversationParticipant.updateMany({
    where: { userId: targetId, conversationId, role: { not: "OWNER" } },
    data: { role },
  });
  if (count === 0) throw new HttpError(404, "Member not found");
  emit("GROUP_UPDATED", conversationId, await memberIdsOf(conversationId));
};

export const transferOwnership = async (me, conversationId, targetId) => {
  const mine = await requireMember(me, conversationId);
  if (mine.role !== "OWNER") throw new HttpError(403, "Only the group owner can transfer ownership");
  if (!isUuid(targetId) || targetId === me) throw new HttpError(400, "Invalid member");

  await prisma.$transaction(async (tx) => {
    const claim = await tx.conversationParticipant.updateMany({
      where: { userId: targetId, conversationId },
      data: { role: "OWNER" },
    });
    if (claim.count === 0) throw new HttpError(404, "Member not found");
    await tx.conversationParticipant.update({
      where: { userId_conversationId: { userId: me, conversationId } },
      data: { role: "ADMIN" },
    });
  });
  emit("GROUP_UPDATED", conversationId, await memberIdsOf(conversationId));
};
