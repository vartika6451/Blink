"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import api from "../utils/api";

export const notificationTarget = (n) => (n.type === "FRIEND_REQUEST" || n.type === "FRIEND_REQUEST_ACCEPTED" ? "/friends" : "/chat");

const NotificationBell = () => {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const wrapperRef = useRef(null);

  const refreshCount = useCallback(async () => {
    try {
      const res = await api.get("/notifications/unread-count");
      setUnread(res.data.unreadCount || 0);
    } catch {
      /* the badge is best effort */
    }
  }, []);

  // Poll the badge every 30 s and when the tab regains focus.
  useEffect(() => {
    refreshCount();
    const timer = setInterval(refreshCount, 30000);
    window.addEventListener("focus", refreshCount);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refreshCount);
    };
  }, [refreshCount]);

  const loadItems = async () => {
    setLoading(true);
    try {
      const res = await api.get("/notifications", { params: { limit: 8 } });
      setItems(res.data.notifications || []);
      setUnread(res.data.unreadCount || 0);
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) loadItems();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const openItem = async (n) => {
    setOpen(false);
    if (!n.read) {
      api.post(`/notifications/${n.id}/read`).then(refreshCount).catch(() => {});
    }
    router.push(notificationTarget(n));
  };

  const markAll = async () => {
    await api.post("/notifications/read-all").catch(() => {});
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnread(0);
  };

  return (
    <div ref={wrapperRef} className="fixed top-5 right-20 z-40">
      <button
        onClick={toggle}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        className="relative p-2.5 rounded-full bg-white dark:bg-zinc-900 border border-zinc-200/60 dark:border-zinc-800 text-zinc-500 hover:text-[var(--color-brand-accent-pink)] hover:scale-105 active:scale-95 transition-all shadow-sm cursor-pointer flex items-center justify-center"
      >
        <Bell size={15} />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--color-brand-accent-pink)] text-white text-[9px] font-bold flex items-center justify-center">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-xl overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-100 dark:border-zinc-800">
            <span className="text-xs font-bold text-zinc-700 dark:text-zinc-200">Notifications</span>
            <button onClick={markAll} disabled={unread === 0} className="text-[10px] font-bold text-gray-500 underline disabled:opacity-40">
              Mark all read
            </button>
          </div>
          <ul className="max-h-80 overflow-y-auto">
            {loading && items.length === 0 ? (
              <li className="px-4 py-6 text-center text-xs text-gray-400">Loading...</li>
            ) : items.length === 0 ? (
              <li className="px-4 py-6 text-center text-xs text-gray-400">You're all caught up.</li>
            ) : (
              items.map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => openItem(n)}
                    className={`w-full text-left px-4 py-3 border-b border-zinc-50 dark:border-zinc-800/60 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 ${n.read ? "" : "bg-pink-50/40 dark:bg-pink-950/10"}`}
                  >
                    <span className="block text-xs font-semibold text-zinc-800 dark:text-zinc-100">{n.title}</span>
                    {n.body && <span className="block text-[11px] text-gray-500 mt-0.5">{n.body}</span>}
                    <span className="block text-[10px] text-gray-400 mt-1">{new Date(n.createdAt).toLocaleString()}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="block text-center text-[11px] font-bold text-gray-500 hover:text-gray-800 py-3 border-t border-zinc-100 dark:border-zinc-800"
          >
            View all and settings
          </Link>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
