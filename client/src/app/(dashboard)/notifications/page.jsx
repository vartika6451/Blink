"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import api from "../../../utils/api";
import { notificationTarget } from "../../../components/NotificationBell";
import { toast } from "react-hot-toast";

const TYPE_LABELS = {
  FRIEND_REQUEST: "Friend requests",
  FRIEND_REQUEST_ACCEPTED: "Friend request accepted",
  SCHEDULED_MESSAGE_SENT: "Scheduled message sent",
  CALL_REMINDER: "Scheduled call reminders",
  GROUP_ADDED: "Added to a group",
};

const NotificationsPage = () => {
  const router = useRouter();
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [prefs, setPrefs] = useState(null);

  const load = useCallback(async () => {
    try {
      const [list, prefRes] = await Promise.all([
        api.get("/notifications", { params: { limit: 30 } }),
        api.get("/notifications/preferences"),
      ]);
      setItems(list.data.notifications);
      setNextCursor(list.data.nextCursor);
      setUnread(list.data.unreadCount);
      setPrefs(prefRes.data.preferences);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load notifications");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.get("/notifications", { params: { limit: 30, cursor: nextCursor } });
      setItems((prev) => [...prev, ...res.data.notifications]);
      setNextCursor(res.data.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const markAll = async () => {
    try {
      await api.post("/notifications/read-all");
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnread(0);
    } catch (err) {
      toast.error("Failed to mark notifications as read");
    }
  };

  const open = async (n) => {
    if (!n.read) api.post(`/notifications/${n.id}/read`).catch(() => {});
    router.push(notificationTarget(n));
  };

  const togglePref = async (type) => {
    const next = !prefs[type];
    setPrefs((p) => ({ ...p, [type]: next })); // optimistic
    try {
      const res = await api.put("/notifications/preferences", { preferences: { [type]: next } });
      setPrefs(res.data.preferences);
    } catch (err) {
      setPrefs((p) => ({ ...p, [type]: !next }));
      toast.error("Failed to save preference");
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-3xl mx-auto w-full flex flex-col gap-8">
        <section>
          <div className="flex items-center justify-between mb-4">
            <h1 className="text-xl font-bold text-zinc-800 dark:text-zinc-100">Notifications</h1>
            <button onClick={markAll} disabled={unread === 0} className="text-xs font-bold text-gray-500 underline disabled:opacity-40">
              Mark all as read
            </button>
          </div>

          {loading ? (
            <p className="text-xs text-gray-400 py-8 text-center">Loading...</p>
          ) : items.length === 0 ? (
            <p className="text-xs text-gray-400 py-8 text-center">No notifications yet.</p>
          ) : (
            <ul className="bg-white dark:bg-zinc-900 border border-zinc-150 dark:border-zinc-800 rounded-2xl overflow-hidden">
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => open(n)}
                    className={`w-full text-left px-5 py-4 border-b border-zinc-100 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 ${n.read ? "" : "bg-pink-50/40 dark:bg-pink-950/10"}`}
                  >
                    <span className="block text-sm font-semibold text-zinc-800 dark:text-zinc-100">{n.title}</span>
                    {n.body && <span className="block text-xs text-gray-500 mt-0.5">{n.body}</span>}
                    <span className="block text-[10px] text-gray-400 mt-1">{new Date(n.createdAt).toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {nextCursor && (
            <div className="text-center mt-4">
              <button onClick={loadMore} disabled={loadingMore} className="text-xs font-bold text-gray-500 underline disabled:opacity-50">
                {loadingMore ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </section>

        <section>
          <h2 className="text-sm font-bold text-zinc-800 dark:text-zinc-100 mb-1">Notification settings</h2>
          <p className="text-xs text-gray-500 mb-4">
            Notifications are shown inside Blink only. They never include message text. Browser push notifications are not available yet.
          </p>
          {prefs && (
            <ul className="bg-white dark:bg-zinc-900 border border-zinc-150 dark:border-zinc-800 rounded-2xl divide-y divide-zinc-100 dark:divide-zinc-800">
              {Object.entries(TYPE_LABELS).map(([type, label]) => (
                <li key={type} className="flex items-center justify-between px-5 py-3">
                  <label htmlFor={`pref-${type}`} className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                    {label}
                  </label>
                  <input
                    id={`pref-${type}`}
                    type="checkbox"
                    checked={prefs[type]}
                    onChange={() => togglePref(type)}
                    className="w-4 h-4 accent-[var(--color-brand-accent-pink)]"
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

export default NotificationsPage;
