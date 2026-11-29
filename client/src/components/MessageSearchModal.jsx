"use client";

import React, { useEffect, useRef, useState } from "react";
import { Search, Loader2 } from "lucide-react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import api from "../utils/api";

const EXAMPLES = ["meeting last week", "invoice from sam", "dinner yesterday", "address this month"];

const MessageSearchModal = ({ isOpen, onClose, activeChat, onOpenConversation }) => {
  const [query, setQuery] = useState("");
  const [thisChatOnly, setThisChatOnly] = useState(false);
  const [results, setResults] = useState(null); // null = not searched yet
  const [interpretation, setInterpretation] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setResults(null);
      setInterpretation([]);
      setNextCursor(null);
      setThisChatOnly(false);
    }
  }, [isOpen]);

  const run = async (cursor) => {
    const text = query.trim();
    if (text.length < 2) return;
    const id = ++requestId.current;
    setLoading(true);
    try {
      const res = await api.get("/chat/search", {
        params: {
          q: text,
          tz: new Date().getTimezoneOffset(),
          limit: 20,
          ...(thisChatOnly && activeChat?.id ? { conversationId: activeChat.id } : {}),
          ...(cursor ? { cursor } : {}),
        },
      });
      if (id !== requestId.current) return; // a newer search started
      setResults((prev) => (cursor ? [...(prev || []), ...res.data.results] : res.data.results));
      setInterpretation(res.data.query.description);
      setNextCursor(res.data.nextCursor);
    } catch (err) {
      if (id === requestId.current) toast.error(err.response?.data?.message || "Search failed");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    run(null);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Search messages" size="md">
      <div className="flex flex-col gap-4">
        <form onSubmit={submit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={200}
              aria-label="Search messages"
              placeholder='Try "invoice from sam last week"'
              className="w-full pl-9 pr-3 py-2.5 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent"
            />
          </div>
          <button type="submit" disabled={loading || query.trim().length < 2} className="px-4 rounded-xl text-xs font-bold bg-[var(--color-brand-accent-pink)] text-white disabled:opacity-50">
            Search
          </button>
        </form>

        {activeChat?.id && (
          <label className="flex items-center gap-2 text-[11px] text-gray-500">
            <input type="checkbox" checked={thisChatOnly} onChange={(e) => setThisChatOnly(e.target.checked)} className="accent-[var(--color-brand-accent-pink)]" />
            Only search in {activeChat.user.name}
          </label>
        )}

        <p className="text-[10px] text-gray-400">
          Words are matched exactly (not by meaning). Understands "today", "yesterday", "last week", "this month", "last 7 days", "from name" and "from me". Searches only your own conversations, on this server.
        </p>

        {results === null ? (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((ex) => (
              <button key={ex} onClick={() => setQuery(ex)} className="text-[10px] px-2.5 py-1 rounded-full border border-zinc-200 dark:border-zinc-700 text-gray-500 hover:bg-zinc-50 dark:hover:bg-zinc-800">
                {ex}
              </button>
            ))}
          </div>
        ) : (
          <div aria-live="polite">
            {interpretation.length > 0 && <p className="text-[10px] text-gray-400 mb-2">Searching for: {interpretation.join(", ")}</p>}
            {results.length === 0 ? (
              <p className="text-xs text-gray-400 text-center py-6">No messages found.</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto flex flex-col">
                {results.map(({ message, conversation }) => (
                  <li key={message.id}>
                    <button
                      onClick={() => {
                        onOpenConversation(conversation.id);
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                    >
                      <span className="flex justify-between gap-3 text-[10px] text-gray-400">
                        <span className="truncate font-semibold">
                          {conversation.name} · {message.sender?.name}
                        </span>
                        <span className="shrink-0">{new Date(message.createdAt).toLocaleDateString()}</span>
                      </span>
                      <span className="block text-xs text-zinc-700 dark:text-zinc-200 mt-0.5 line-clamp-2">{message.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {nextCursor && (
              <button onClick={() => run(nextCursor)} disabled={loading} className="block mx-auto mt-2 text-[11px] font-bold text-gray-500 underline disabled:opacity-50">
                {loading ? <Loader2 size={12} className="animate-spin inline" /> : "Load more"}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default MessageSearchModal;
