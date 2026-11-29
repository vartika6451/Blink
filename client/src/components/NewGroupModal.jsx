"use client";

import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import Avatar from "./Avatar";
import api from "../utils/api";

const NewGroupModal = ({ isOpen, onClose, onCreated }) => {
  const [friends, setFriends] = useState([]);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTitle("");
    setDescription("");
    setSelected([]);
    setLoading(true);
    api
      .get("/friends")
      .then((res) => setFriends(res.data.friends || []))
      .catch(() => toast.error("Failed to load friends"))
      .finally(() => setLoading(false));
  }, [isOpen]);

  const toggle = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post("/groups", { title, description: description || undefined, memberIds: selected });
      toast.success("Group created");
      onCreated(res.data.conversationId);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to create group");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New Group" size="md">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-[11px] font-bold text-gray-500">
          Group name
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            required
            className="px-3 py-2 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent font-normal text-zinc-800 dark:text-zinc-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-bold text-gray-500">
          Description (optional)
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={300}
            className="px-3 py-2 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent font-normal text-zinc-800 dark:text-zinc-100"
          />
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-[11px] font-bold text-gray-500 mb-1">Add friends ({selected.length} selected, at least 2)</legend>
          <div className="max-h-56 overflow-y-auto flex flex-col gap-1">
            {loading ? (
              <p className="text-xs text-gray-400 py-4 text-center">Loading...</p>
            ) : friends.length === 0 ? (
              <p className="text-xs text-gray-400 py-4 text-center">You need friends before you can make a group. Add some on the Connect page.</p>
            ) : (
              friends.map((f) => (
                <label key={f.id} className="flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer">
                  <input type="checkbox" checked={selected.includes(f.id)} onChange={() => toggle(f.id)} className="accent-[var(--color-brand-accent-pink)]" />
                  <Avatar src={f.profileImage} username={f.name} size="sm" className="rounded-full" />
                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">{f.name}</span>
                  <span className="text-[10px] text-gray-400">@{f.username}</span>
                </label>
              ))
            )}
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={saving || !title.trim() || selected.length < 2}
          className="py-2.5 rounded-xl text-xs font-bold bg-[var(--color-brand-accent-pink)] text-white disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? "Creating..." : "Create group"}
        </button>
      </form>
    </Modal>
  );
};

export default NewGroupModal;
