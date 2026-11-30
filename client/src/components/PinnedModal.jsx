"use client";

import React from "react";
import Modal from "./Modal";

const PinnedModal = ({ isOpen, onClose, pins, onUnpin }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="Pinned messages" size="md">
    {pins.length === 0 ? (
      <p className="text-xs text-gray-400 text-center py-8">Nothing is pinned.</p>
    ) : (
      <ul className="flex flex-col gap-2 max-h-96 overflow-y-auto">
        {pins.map((m) => (
          <li key={m.id} className="flex items-start justify-between gap-3 px-3 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/40">
            <div className="min-w-0">
              <span className="block text-[10px] text-gray-400">{m.sender?.name} · {new Date(m.createdAt).toLocaleString()}</span>
              <span className="block text-xs text-zinc-700 dark:text-zinc-200 mt-0.5 break-words">{m.text || "📎 Attachment"}</span>
            </div>
            <button onClick={() => onUnpin(m)} className="text-[10px] font-bold text-gray-500 underline shrink-0">Unpin</button>
          </li>
        ))}
      </ul>
    )}
  </Modal>
);

export default PinnedModal;
