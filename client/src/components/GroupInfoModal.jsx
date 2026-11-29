"use client";

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import Avatar from "./Avatar";
import api from "../utils/api";

const small =
  "px-2 py-1 rounded-lg text-[10px] font-bold border border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer";

const GroupInfoModal = ({ isOpen, onClose, conversationId, currentUserId, onChanged, onLeft }) => {
  const [group, setGroup] = useState(null);
  const [friends, setFriends] = useState([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [adding, setAdding] = useState([]);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/groups/${conversationId}`);
      setGroup(res.data.group);
      setTitle(res.data.group.title || "");
      setDescription(res.data.group.description || "");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load group");
      onClose();
    }
  }, [conversationId, onClose]);

  useEffect(() => {
    if (!isOpen || !conversationId) return;
    setGroup(null);
    setAdding([]);
    load();
    api.get("/friends").then((res) => setFriends(res.data.friends || [])).catch(() => {});
  }, [isOpen, conversationId, load]);

  const run = async (fn, success) => {
    try {
      await fn();
      if (success) toast.success(success);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.message || "Something went wrong");
    }
  };

  const isManager = group && (group.myRole === "OWNER" || group.myRole === "ADMIN");
  const isOwner = group?.myRole === "OWNER";
  const memberIds = new Set((group?.members || []).map((m) => m.id));
  const addable = friends.filter((f) => !memberIds.has(f.id));

  const canRemove = (m) => m.id !== currentUserId && m.role !== "OWNER" && (isOwner || (group.myRole === "ADMIN" && m.role === "MEMBER"));

  const leave = async () => {
    if (!window.confirm("Leave this group?")) return;
    try {
      await api.post(`/groups/${conversationId}/leave`);
      toast.success("You left the group");
      onLeft?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to leave group");
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Group info" size="md">
      {!group ? (
        <p className="text-xs text-gray-400">Loading...</p>
      ) : (
        <div className="flex flex-col gap-5">
          {isManager ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(() => api.patch(`/groups/${conversationId}`, { title, description }), "Group updated");
              }}
              className="flex flex-col gap-2"
            >
              <input aria-label="Group name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} required className="px-3 py-2 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent" />
              <input aria-label="Group description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Description" className="px-3 py-2 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent" />
              <button type="submit" className={`${small} self-start`}>Save</button>
            </form>
          ) : (
            <div>
              <h3 className="text-sm font-bold text-zinc-800 dark:text-zinc-100">{group.title}</h3>
              {group.description && <p className="text-xs text-gray-500 mt-1">{group.description}</p>}
            </div>
          )}

          <section>
            <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-2">{group.members.length} members</h4>
            <ul className="flex flex-col gap-1 max-h-60 overflow-y-auto">
              {group.members.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar src={m.profileImage} username={m.name} size="sm" className="rounded-full" />
                    <span className="text-xs font-semibold truncate text-zinc-700 dark:text-zinc-200">
                      {m.name}
                      {m.id === currentUserId && " (you)"}
                    </span>
                    {m.role !== "MEMBER" && <span className="text-[9px] font-bold uppercase text-[var(--color-brand-accent-pink)]">{m.role.toLowerCase()}</span>}
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    {isOwner && m.id !== currentUserId && m.role !== "OWNER" && (
                      <>
                        <button
                          className={small}
                          onClick={() => run(() => api.put(`/groups/${conversationId}/members/${m.id}/role`, { role: m.role === "ADMIN" ? "MEMBER" : "ADMIN" }), "Role updated")}
                        >
                          {m.role === "ADMIN" ? "Remove admin" : "Make admin"}
                        </button>
                        <button
                          className={small}
                          onClick={() => window.confirm(`Make ${m.name} the owner? You will become an admin.`) && run(() => api.post(`/groups/${conversationId}/transfer`, { userId: m.id }), "Ownership transferred")}
                        >
                          Make owner
                        </button>
                      </>
                    )}
                    {canRemove(m) && (
                      <button className={small} onClick={() => window.confirm(`Remove ${m.name}?`) && run(() => api.delete(`/groups/${conversationId}/members/${m.id}`), "Member removed")}>
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {isManager && (
            <section>
              <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-2">Add friends</h4>
              {addable.length === 0 ? (
                <p className="text-[11px] text-gray-400">All your friends are already in this group.</p>
              ) : (
                <>
                  <div className="max-h-32 overflow-y-auto flex flex-col gap-1">
                    {addable.map((f) => (
                      <label key={f.id} className="flex items-center gap-2 text-xs px-2 py-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={adding.includes(f.id)}
                          onChange={() => setAdding((p) => (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]))}
                          className="accent-[var(--color-brand-accent-pink)]"
                        />
                        {f.name}
                      </label>
                    ))}
                  </div>
                  <button
                    disabled={adding.length === 0}
                    onClick={() => run(async () => { await api.post(`/groups/${conversationId}/members`, { userIds: adding }); setAdding([]); }, "Members added")}
                    className={`${small} mt-2 disabled:opacity-50`}
                  >
                    Add selected
                  </button>
                  <p className="text-[10px] text-gray-400 mt-2">New members can read the earlier messages in the group.</p>
                </>
              )}
            </section>
          )}

          <button onClick={leave} className="self-start text-[11px] font-bold text-red-500 underline">
            Leave group
          </button>
        </div>
      )}
    </Modal>
  );
};

export default GroupInfoModal;
