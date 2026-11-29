import {
  sendFriendRequest,
  respondToRequest,
  cancelFriendRequest,
  removeFriend,
  blockUser,
  unblockUser,
  listFriends,
  listRequests,
  listBlocked,
} from "../services/friendService.js";
import { sendMessageToUser } from "../socket/registry.js";

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

const publicSelf = (u) => ({ id: u.id, name: u.name, username: u.username, profileImage: u.profileImage });

export const getFriends = wrap(async (req, res) => {
  res.json({ success: true, friends: await listFriends(req.user.id) });
});

export const getRequests = wrap(async (req, res) => {
  res.json({ success: true, ...(await listRequests(req.user.id)) });
});

export const createRequest = wrap(async (req, res) => {
  const result = await sendFriendRequest(req.user.id, req.body?.userId);
  if (result.status === "ACCEPTED") {
    sendMessageToUser(result.otherUserId, { type: "FRIEND_REQUEST_ACCEPTED", payload: { user: publicSelf(req.user) } });
  } else {
    sendMessageToUser(result.otherUserId, {
      type: "FRIEND_REQUEST",
      payload: { id: result.request.id, user: publicSelf(req.user), createdAt: result.request.createdAt },
    });
  }
  res.status(201).json({ success: true, status: result.status, requestId: result.request.id });
});

export const acceptRequest = wrap(async (req, res) => {
  const result = await respondToRequest(req.user.id, req.params.requestId, true);
  sendMessageToUser(result.otherUserId, { type: "FRIEND_REQUEST_ACCEPTED", payload: { user: publicSelf(req.user) } });
  res.json({ success: true, status: "ACCEPTED" });
});

export const declineRequest = wrap(async (req, res) => {
  await respondToRequest(req.user.id, req.params.requestId, false);
  res.json({ success: true, status: "DECLINED" }); // the sender is not notified of declines
});

export const cancelRequest = wrap(async (req, res) => {
  await cancelFriendRequest(req.user.id, req.params.requestId);
  res.json({ success: true });
});

export const deleteFriend = wrap(async (req, res) => {
  await removeFriend(req.user.id, req.params.userId);
  res.json({ success: true });
});

export const getBlocked = wrap(async (req, res) => {
  res.json({ success: true, blocked: await listBlocked(req.user.id) });
});

export const createBlock = wrap(async (req, res) => {
  await blockUser(req.user.id, req.body?.userId);
  res.status(201).json({ success: true });
});

export const deleteBlock = wrap(async (req, res) => {
  await unblockUser(req.user.id, req.params.userId);
  res.json({ success: true });
});
