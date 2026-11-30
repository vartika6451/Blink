"use client";

import React, { useCallback, useEffect, useState } from "react";
import Modal from "./Modal";
import AttachmentView from "./AttachmentView";
import api from "../utils/api";

const TABS = [
  { kind: "IMAGE", label: "Photos" },
  { kind: "VIDEO", label: "Videos" },
  { kind: "AUDIO", label: "Audio" },
  { kind: "DOCUMENT", label: "Files" },
];

const SharedMediaModal = ({ isOpen, onClose, conversationId }) => {
  const [kind, setKind] = useState("IMAGE");
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (cursor) => {
      setLoading(true);
      try {
        const res = await api.get(`/chat/conversation/${conversationId}/media`, { params: { kind, limit: 24, ...(cursor ? { cursor } : {}) } });
        setItems((prev) => (cursor ? [...prev, ...res.data.media] : res.data.media));
        setNextCursor(res.data.nextCursor);
      } finally {
        setLoading(false);
      }
    },
    [conversationId, kind]
  );

  useEffect(() => {
    if (isOpen && conversationId) load(null);
  }, [isOpen, conversationId, kind, load]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Shared media" size="md">
      <div className="flex flex-col gap-4">
        <div className="flex gap-2" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.kind}
              role="tab"
              aria-selected={kind === t.kind}
              onClick={() => setKind(t.kind)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border ${kind === t.kind ? "bg-[var(--color-brand-accent-pink)] text-white border-transparent" : "border-zinc-200 dark:border-zinc-700 text-gray-500"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {items.length === 0 && !loading ? (
          <p className="text-xs text-gray-400 text-center py-8">Nothing shared here yet.</p>
        ) : (
          <div className={`grid gap-3 max-h-96 overflow-y-auto ${kind === "IMAGE" || kind === "VIDEO" ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-1"}`}>
            {items.map((a) => (
              <AttachmentView key={a.id} attachment={a} compact={kind === "IMAGE" || kind === "VIDEO"} />
            ))}
          </div>
        )}
        {nextCursor && (
          <button onClick={() => load(nextCursor)} disabled={loading} className="self-center text-[11px] font-bold text-gray-500 underline disabled:opacity-50">
            {loading ? "Loading..." : "Load more"}
          </button>
        )}
      </div>
    </Modal>
  );
};

export default SharedMediaModal;
