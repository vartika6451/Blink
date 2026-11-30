"use client";

import React, { useState } from "react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import api from "../utils/api";

const OPTIONS = [
  { seconds: null, label: "Off" },
  { seconds: 3600, label: "1 hour" },
  { seconds: 86400, label: "1 day" },
  { seconds: 604800, label: "7 days" },
];

const DisappearingModal = ({ isOpen, onClose, conversationId, current }) => {
  const [saving, setSaving] = useState(false);

  const choose = async (seconds) => {
    setSaving(true);
    try {
      await api.put(`/chat/conversation/${conversationId}/disappearing`, { seconds });
      toast.success(seconds ? "Disappearing messages turned on" : "Disappearing messages turned off");
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not change the timer");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Disappearing messages" size="md">
      <div className="flex flex-col gap-4">
        <p className="text-xs text-gray-500 leading-relaxed">
          New messages in this chat are deleted for everyone after the time you choose. Messages already sent are not affected. People can still
          copy or screenshot a message before it disappears.
        </p>
        <div role="radiogroup" aria-label="Timer" className="flex flex-col gap-1">
          {OPTIONS.map((o) => (
            <button
              key={String(o.seconds)}
              role="radio"
              aria-checked={(current || null) === o.seconds}
              disabled={saving}
              onClick={() => choose(o.seconds)}
              className={`text-left px-4 py-2.5 rounded-xl text-xs font-semibold border ${(current || null) === o.seconds ? "border-[var(--color-brand-accent-pink)] bg-pink-50 dark:bg-pink-950/20" : "border-zinc-200 dark:border-zinc-700"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
};

export default DisappearingModal;
