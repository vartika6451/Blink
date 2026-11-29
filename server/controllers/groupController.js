import {
  createGroup,
  getGroup,
  updateGroup,
  addMembers,
  removeMember,
  leaveGroup,
  setMemberRole,
  transferOwnership,
} from "../services/groupService.js";

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

export const create = wrap(async (req, res) => {
  const c = await createGroup(req.user.id, req.body || {});
  res.status(201).json({ success: true, conversationId: c.id });
});
export const get = wrap(async (req, res) => res.json({ success: true, group: await getGroup(req.user.id, req.params.id) }));
export const update = wrap(async (req, res) => {
  await updateGroup(req.user.id, req.params.id, req.body);
  res.json({ success: true });
});
export const add = wrap(async (req, res) => {
  res.json({ success: true, added: await addMembers(req.user.id, req.params.id, req.body?.userIds) });
});
export const remove = wrap(async (req, res) => {
  await removeMember(req.user.id, req.params.id, req.params.userId);
  res.json({ success: true });
});
export const leave = wrap(async (req, res) => {
  await leaveGroup(req.user.id, req.params.id);
  res.json({ success: true });
});
export const role = wrap(async (req, res) => {
  await setMemberRole(req.user.id, req.params.id, req.params.userId, req.body?.role);
  res.json({ success: true });
});
export const transfer = wrap(async (req, res) => {
  await transferOwnership(req.user.id, req.params.id, req.body?.userId);
  res.json({ success: true });
});
