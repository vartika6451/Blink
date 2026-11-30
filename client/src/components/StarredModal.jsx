"use client";

import React, { useCallback, useEffect, useState } from "react";
import Modal from "./Modal";
import api from "../utils/api";

const StarredModal = ({ isOpen, onClose, onOpenConversation }) => {
  const [items, setItems] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (cursor) => {
    setLoading(true);
    try {
      const res = await api.get("/chat/starred", { params: { limit: 20, ...(cursor ? { cursor } : {}) } });
      setItems((prev) => (cursor ? [...(prev || []), ...res.data.items] : res.data.items));
      setNextCursor(res.data.nextCursor);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setItems(null);
      load(null);
    }
  }, [isOpen, load]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Starred messages" size="md">
      {items === null ? (
        <p className="text-xs text-gray-400">Loading...</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-gray-400 text-center py-8">Star a message to find it here later. Only you can see your stars.</p>
      ) : (
        <ul className="max-h-96 overflow-y-auto">
          {items.map(({ message, conversation }) => (
            <li key={message.id}>
              <button
                onClick={() => {
                  onOpenConversation(conversation.id);
                  onClose();
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <span className="flex justify-between text-[10px] text-gray-400">
                  <span className="font-semibold truncate">{conversation.name} · {message.sender?.name}</span>
                  <span>{new Date(message.createdAt).toLocaleDateString()}</span>
                </span>
                <span className="block text-xs text-zinc-700 dark:text-zinc-200 mt-0.5 line-clamp-2">{message.text || "📎 Attachment"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {nextCursor && (
        <button onClick={() => load(nextCursor)} disabled={loading} className="block mx-auto mt-2 text-[11px] font-bold text-gray-500 underline disabled:opacity-50">
          Load more
        </button>
      )}
    </Modal>
  );
};

export default StarredModal;
