"use client";

import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import api from "../utils/api";

const ForwardModal = ({ isOpen, onClose, message, conversations }) => {
  const [selected, setSelected] = useState([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (isOpen) setSelected([]);
  }, [isOpen]);

  const toggle = (id) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 5 ? (toast.error("You can forward to up to 5 chats at once"), prev) : [...prev, id]));

  const send = async () => {
    setSending(true);
    try {
      await api.post(`/chat/message/${message.id}/forward`, { conversationIds: selected });
      toast.success(`Forwarded to ${selected.length} ${selected.length === 1 ? "chat" : "chats"}`);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not forward the message");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Forward message" size="md">
      <div className="flex flex-col gap-4">
        {message && <p className="text-xs text-gray-500 border-l-2 border-zinc-300 pl-3 line-clamp-3">{message.text}</p>}
        <fieldset className="max-h-64 overflow-y-auto flex flex-col gap-1">
          <legend className="sr-only">Choose chats</legend>
          {conversations.map((c) => (
            <label key={c.id} className="flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer text-xs font-semibold text-zinc-700 dark:text-zinc-200">
              <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} className="accent-[var(--color-brand-accent-pink)]" />
              {c.user.name}
              {c.isGroup && <span className="text-[10px] text-gray-400">group</span>}
            </label>
          ))}
        </fieldset>
        <button onClick={send} disabled={sending || selected.length === 0} className="py-2.5 rounded-xl text-xs font-bold bg-[var(--color-brand-accent-pink)] text-white disabled:opacity-50">
          {sending ? "Forwarding..." : `Forward${selected.length ? ` to ${selected.length}` : ""}`}
        </button>
      </div>
    </Modal>
  );
};

export default ForwardModal;
