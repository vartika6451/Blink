// services/friendService.js
// Friend requests, friendships and blocks. All rules live here; controllers only parse input.
import { prisma } from "../config/prisma.js";
import { isUuid, HttpError } from "../utils/validate.js";
import { isBotUser } from "../utils/bots.js";
import { orderedPair } from "../utils/friendUtils.js";
import { clients } from "../socket/registry.js";
import { getPrivacyMap } from "./privacyService.js";
import { presenceFor } from "../utils/privacy.js";

const PUBLIC_USER = { id: true, name: true, username: true, profileImage: true, bio: true };
const notFoundUser = () => new HttpError(404, "User not found");

/** True when either user has blocked the other. */
export const isBlockedEitherWay = async (a, b) => {
  const row = await prisma.userBlock.findFirst({
    where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
    select: { id: true },
  });
  return Boolean(row);
};

export const areFriends = async (a, b) => {
  const [userAId, userBId] = orderedPair(a, b);
  const row = await prisma.friendship.findUnique({
    where: { userAId_userBId: { userAId, userBId } },
    select: { id: true },
  });
  return Boolean(row);
};

/** Loads a user the caller may interact with. Blocked users look exactly like missing users. */
const loadInteractableUser = async (me, targetId) => {
  if (!isUuid(targetId) || targetId === me) throw notFoundUser();
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { ...PUBLIC_USER, email: true, username: true } });
  if (!target || isBotUser(target) || (await isBlockedEitherWay(me, targetId))) throw notFoundUser();
  return target;
};

const createFriendship = async (client, a, b) => {
  const [userAId, userBId] = orderedPair(a, b);
  try {
    await client.friendship.create({ data: { userAId, userBId } });
  } catch (err) {
    if (err.code !== "P2002") throw err; // already friends
  }
};

/** @returns {{status: "PENDING"|"ACCEPTED", request: object, otherUserId: string}} */
export const sendFriendRequest = async (me, targetId) => {
  await loadInteractableUser(me, targetId);
  if (await areFriends(me, targetId)) throw new HttpError(409, "You are already friends");

  // They already asked us: sending a request back accepts theirs.
  const incoming = await prisma.friendRequest.findUnique({
    where: { senderId_receiverId: { senderId: targetId, receiverId: me } },
  });
  if (incoming?.status === "PENDING") {
    return respondToRequest(me, incoming.id, true);
  }

  const existing = await prisma.friendRequest.findUnique({
    where: { senderId_receiverId: { senderId: me, receiverId: targetId } },
  });
  if (existing?.status === "PENDING") throw new HttpError(409, "Friend request already sent");

  const request = await prisma.friendRequest.upsert({
    where: { senderId_receiverId: { senderId: me, receiverId: targetId } },
    create: { senderId: me, receiverId: targetId },
    update: { status: "PENDING", respondedAt: null, createdAt: new Date() },
  });
  return { status: "PENDING", request, otherUserId: targetId };
};

export const respondToRequest = async (me, requestId, accept) => {
  if (!isUuid(requestId)) throw new HttpError(404, "Request not found");

  const result = await prisma.$transaction(async (tx) => {
    // Conditional update: only the receiver can resolve a pending request, once.
    const claim = await tx.friendRequest.updateMany({
      where: { id: requestId, receiverId: me, status: "PENDING" },
      data: { status: accept ? "ACCEPTED" : "DECLINED", respondedAt: new Date() },
    });
    if (claim.count === 0) throw new HttpError(404, "Request not found");

    const request = await tx.friendRequest.findUnique({ where: { id: requestId } });
    if (accept) {
      if (await isBlockedEitherWay(me, request.senderId)) throw new HttpError(404, "Request not found");
      await createFriendship(tx, request.senderId, request.receiverId);
    }
    return request;
  });

  return { status: accept ? "ACCEPTED" : "DECLINED", request: result, otherUserId: result.senderId };
};

export const cancelFriendRequest = async (me, requestId) => {
  if (!isUuid(requestId)) throw new HttpError(404, "Request not found");
  const { count } = await prisma.friendRequest.updateMany({
    where: { id: requestId, senderId: me, status: "PENDING" },
    data: { status: "CANCELLED", respondedAt: new Date() },
  });
  if (count === 0) throw new HttpError(404, "Request not found");
};

export const removeFriend = async (me, otherId) => {
  if (!isUuid(otherId)) throw notFoundUser();
  const [userAId, userBId] = orderedPair(me, otherId);
  const { count } = await prisma.friendship.deleteMany({ where: { userAId, userBId } });
  if (count === 0) throw notFoundUser();
  // Clear the request history so either side can send a fresh request later.
  await prisma.friendRequest.deleteMany({
    where: { OR: [{ senderId: me, receiverId: otherId }, { senderId: otherId, receiverId: me }] },
  });
};

export const blockUser = async (me, targetId) => {
  if (!isUuid(targetId) || targetId === me) throw notFoundUser();
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
  if (!target) throw notFoundUser();

  const [userAId, userBId] = orderedPair(me, targetId);
  await prisma.$transaction([
    prisma.userBlock.upsert({
      where: { blockerId_blockedId: { blockerId: me, blockedId: targetId } },
      create: { blockerId: me, blockedId: targetId },
      update: {},
    }),
    prisma.friendship.deleteMany({ where: { userAId, userBId } }),
    prisma.friendRequest.deleteMany({
      where: { OR: [{ senderId: me, receiverId: targetId }, { senderId: targetId, receiverId: me }] },
    }),
  ]);
};

export const unblockUser = async (me, targetId) => {
  if (!isUuid(targetId)) throw notFoundUser();
  await prisma.userBlock.deleteMany({ where: { blockerId: me, blockedId: targetId } });
};

export const listFriends = async (me) => {
  const rows = await prisma.friendship.findMany({
    where: { OR: [{ userAId: me }, { userBId: me }] },
    include: { userA: { select: PUBLIC_USER }, userB: { select: PUBLIC_USER } },
    orderBy: { createdAt: "desc" },
  });
  const friends = rows.map((r) => ({ friend: r.userAId === me ? r.userB : r.userA, since: r.createdAt }));
  const privacy = await getPrivacyMap(friends.map((f) => f.friend.id));
  return friends.map(({ friend, since }) => ({ ...friend, status: presenceFor(clients.has(friend.id), privacy.get(friend.id)), since }));
};

export const listRequests = async (me) => {
  const [incoming, outgoing] = await Promise.all([
    prisma.friendRequest.findMany({
      where: { receiverId: me, status: "PENDING" },
      include: { sender: { select: PUBLIC_USER } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.friendRequest.findMany({
      where: { senderId: me, status: "PENDING" },
      include: { receiver: { select: PUBLIC_USER } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return {
    incoming: incoming.map((r) => ({ id: r.id, createdAt: r.createdAt, user: r.sender })),
    outgoing: outgoing.map((r) => ({ id: r.id, createdAt: r.createdAt, user: r.receiver })),
  };
};

export const listBlocked = async (me) => {
  const rows = await prisma.userBlock.findMany({
    where: { blockerId: me },
    include: { blocked: { select: PUBLIC_USER } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({ ...r.blocked, blockedAt: r.createdAt }));
};

/**
 * For a set of user ids, how the caller relates to each: friend, request_sent, request_received or none.
 * @returns {Promise<Map<string, {relationship: string, requestId?: string}>>}
 */
export const getRelationships = async (me, userIds) => {
  const result = new Map(userIds.map((id) => [id, { relationship: "none" }]));
  if (userIds.length === 0) return result;

  const [friendships, requests] = await Promise.all([
    prisma.friendship.findMany({
      where: { OR: [{ userAId: me, userBId: { in: userIds } }, { userBId: me, userAId: { in: userIds } }] },
      select: { userAId: true, userBId: true },
    }),
    prisma.friendRequest.findMany({
      where: {
        status: "PENDING",
        OR: [{ senderId: me, receiverId: { in: userIds } }, { receiverId: me, senderId: { in: userIds } }],
      },
      select: { id: true, senderId: true, receiverId: true },
    }),
  ]);

  for (const r of requests) {
    if (r.senderId === me) result.set(r.receiverId, { relationship: "request_sent", requestId: r.id });
    else result.set(r.senderId, { relationship: "request_received", requestId: r.id });
  }
  for (const f of friendships) result.set(f.userAId === me ? f.userBId : f.userAId, { relationship: "friend" });
  return result;
};

/** Ids of users the caller has blocked or who blocked the caller. */
export const getBlockedEitherWayIds = async (me) => {
  const rows = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: me }, { blockedId: me }] },
    select: { blockerId: true, blockedId: true },
  });
  return rows.map((r) => (r.blockerId === me ? r.blockedId : r.blockerId));
};

/**
 * Direct (two-person) conversations cannot be used between users where one blocked the other.
 * Larger conversations are unaffected.
 */
export const assertDirectMessagingAllowed = async (senderId, conversationId) => {
  const members = await prisma.conversationParticipant.findMany({
    where: { conversationId },
    select: { userId: true, conversation: { select: { type: true } } },
  });
  if (members.length !== 2 || members[0].conversation.type === "GROUP") return;
  const other = members.find((m) => m.userId !== senderId);
  if (other && (await isBlockedEitherWay(senderId, other.userId))) {
    throw new HttpError(403, "You can't send messages in this conversation");
  }
};
