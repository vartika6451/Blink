"use client";

import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import api from "../utils/api";

const PollModal = ({ isOpen, onClose, conversationId }) => {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setQuestion("");
      setOptions(["", ""]);
      setMultiple(false);
    }
  }, [isOpen]);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  const valid = question.trim() && filled.length >= 2 && new Set(filled.map((o) => o.toLowerCase())).size === filled.length;

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/chat/poll", { conversationId, question, options: filled, multiple });
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not create the poll");
    } finally {
      setSaving(false);
    }
  };

  const input = "px-3 py-2 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent";

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Create a poll" size="md">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <input aria-label="Question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={200} placeholder="Ask a question" required className={input} />
        {options.map((o, i) => (
          <div key={i} className="flex gap-2">
            <input
              aria-label={`Option ${i + 1}`}
              value={o}
              onChange={(e) => setOptions((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
              maxLength={80}
              placeholder={`Option ${i + 1}`}
              className={`${input} flex-1`}
            />
            {options.length > 2 && (
              <button type="button" onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))} aria-label={`Remove option ${i + 1}`} className="text-xs text-gray-400 px-2">
                ✕
              </button>
            )}
          </div>
        ))}
        {options.length < 6 && (
          <button type="button" onClick={() => setOptions((prev) => [...prev, ""])} className="self-start text-[11px] font-bold text-gray-500 underline">
            Add option
          </button>
        )}
        <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-zinc-300">
          <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} className="accent-[var(--color-brand-accent-pink)]" />
          Allow choosing several options
        </label>
        <p className="text-[10px] text-gray-400">Votes are visible to everyone in this chat.</p>
        <button type="submit" disabled={!valid || saving} className="py-2.5 rounded-xl text-xs font-bold bg-[var(--color-brand-accent-pink)] text-white disabled:opacity-50">
          {saving ? "Sending..." : "Send poll"}
        </button>
      </form>
    </Modal>
  );
};

export default PollModal;
