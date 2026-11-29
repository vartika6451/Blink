"use client";

import React, { useState, useEffect, useCallback } from "react";
import { UserPlus, Search, Check, X, MessageSquare, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import Avatar from "../../../components/Avatar";
import Button from "../../../components/Button";
import Modal from "../../../components/Modal";
import api from "../../../utils/api";
import { toast } from "react-hot-toast";

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

const TABS = ["all", "online", "requests", "blocked"];

const smallButton =
  "px-2.5 py-1 rounded-lg text-[10px] font-bold border border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer";

const Friends = () => {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [friends, setFriends] = useState([]);
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [blocked, setBlocked] = useState([]);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalSearchQuery, setModalSearchQuery] = useState("");
  const [modalSearchResults, setModalSearchResults] = useState([]);
  const [modalSearching, setModalSearching] = useState(false);

  const load = useCallback(async () => {
    try {
      const [friendsRes, requestsRes, blockedRes] = await Promise.all([
        api.get("/friends"),
        api.get("/friends/requests"),
        api.get("/friends/blocked"),
      ]);
      setFriends(friendsRes.data.friends || []);
      setIncoming(requestsRes.data.incoming || []);
      setOutgoing(requestsRes.data.outgoing || []);
      setBlocked(blockedRes.data.blocked || []);
    } catch (err) {
      toast.error(errorMessage(err, "Failed to load friends"));
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial load, then refresh every 30 s so new requests and presence show up.
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const searchUsers = useCallback(async (query) => {
    setModalSearching(true);
    try {
      const res = await api.get("/users/search", { params: { q: query } });
      setModalSearchResults((res.data.users || []).filter((u) => !u.isBot));
    } catch (err) {
      toast.error(errorMessage(err, "Search failed"));
    } finally {
      setModalSearching(false);
    }
  }, []);

  useEffect(() => {
    if (modalSearchQuery.trim().length < 2) {
      setModalSearchResults([]);
      return undefined;
    }
    const timer = setTimeout(() => searchUsers(modalSearchQuery.trim()), 400);
    return () => clearTimeout(timer);
  }, [modalSearchQuery, searchUsers]);

  // One helper for every mutation: run it, report the outcome, refresh the lists.
  const act = async (request, successMessage) => {
    try {
      await request();
      if (successMessage) toast.success(successMessage);
      await load();
      if (isAddModalOpen && modalSearchQuery.trim().length >= 2) searchUsers(modalSearchQuery.trim());
    } catch (err) {
      toast.error(errorMessage(err, "Something went wrong"));
    }
  };

  const sendRequest = (u) =>
    act(async () => {
      const res = await api.post("/friends/requests", { userId: u.id });
      if (res.data.status === "ACCEPTED") toast.success(`You and ${u.name} are now friends`);
    }, "Friend request sent");
  const accept = (r) => act(() => api.post(`/friends/requests/${r.id}/accept`), `You and ${r.user.name} are now friends`);
  const decline = (r) => act(() => api.post(`/friends/requests/${r.id}/decline`), "Request declined");
  const cancel = (r) => act(() => api.delete(`/friends/requests/${r.id}`), "Request cancelled");
  const remove = (f) => {
    if (window.confirm(`Remove ${f.name} from your friends?`)) act(() => api.delete(`/friends/${f.id}`), "Friend removed");
  };
  const block = (u) => {
    if (window.confirm(`Block ${u.name}? They won't be able to message you or find you in search.`)) {
      act(() => api.post("/friends/blocks", { userId: u.id }), `${u.name} blocked`);
    }
  };
  const unblock = (u) => act(() => api.delete(`/friends/blocks/${u.id}`), `${u.name} unblocked`);

  const q = searchQuery.toLowerCase();
  const filteredFriends = friends.filter(
    (f) =>
      (f.name.toLowerCase().includes(q) || f.username.toLowerCase().includes(q)) &&
      (activeTab === "all" || (activeTab === "online" && f.status === "online"))
  );

  const tabLabel = (tab) => {
    if (tab === "requests") return `Requests (${incoming.length + outgoing.length})`;
    if (tab === "blocked") return `Blocked (${blocked.length})`;
    return tab;
  };

  const cardClass =
    "p-4 bg-white dark:bg-zinc-900 border border-zinc-150 dark:border-zinc-800/80 rounded-[20px] shadow-[0_2px_12px_rgba(0,0,0,0.01)] flex items-center justify-between gap-3";

  const Person = ({ person }) => (
    <div className="flex items-center gap-3 min-w-0">
      <Avatar src={person.profileImage} username={person.name} status={person.status} size="md" className="rounded-full" />
      <div className="min-w-0">
        <h4 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">{person.name}</h4>
        <p className="text-[10px] text-gray-400 mt-0.5 truncate">@{person.username}</p>
      </div>
    </div>
  );

  const empty = (text) => (
    <div className="col-span-full text-center py-12 text-xs text-gray-400 font-bold uppercase">{text}</div>
  );

  return (
    <div className="flex-1 p-6 overflow-y-auto max-w-5xl mx-auto w-full flex flex-col justify-center">
      <div className="w-full flex flex-col h-full bg-white dark:bg-zinc-900/60 backdrop-blur-md rounded-[24px] border border-zinc-150 dark:border-zinc-800/60 shadow-[0_4px_20px_rgba(0,0,0,0.015)] overflow-hidden min-h-[600px]">
        <div className="flex-1 p-8 overflow-y-auto flex flex-col">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800/80 pb-5 mb-6">
            <div>
              <h2 className="text-xl font-bold text-zinc-800 dark:text-zinc-150 tracking-tight">Friends</h2>
              <p className="text-xs text-gray-400 dark:text-zinc-550 font-semibold mt-1">Manage your friends, requests and blocked users</p>
            </div>
            <Button onClick={() => setIsAddModalOpen(true)} variant="primary" size="sm" iconBefore={<UserPlus size={14} />}>
              Add Friend
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 mb-6 select-none" role="tablist" aria-label="Friends sections">
            {TABS.map((tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-2xl text-xs font-semibold uppercase tracking-wider transition-all cursor-pointer ${
                    isActive
                      ? "bg-[var(--color-brand-accent-pink-light)]/30 text-[var(--color-brand-accent-pink)] border border-[var(--color-brand-accent-pink-light)]/20 shadow-sm"
                      : "bg-transparent text-zinc-400 hover:text-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 border border-transparent"
                  }`}
                >
                  {tabLabel(tab)}
                </button>
              );
            })}
          </div>

          {(activeTab === "all" || activeTab === "online") && (
            <div className="relative mb-6 max-w-sm">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
              <input
                type="text"
                aria-label="Search friends"
                placeholder="Search friends..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-150 dark:border-zinc-800/60 text-xs text-zinc-800 dark:text-zinc-100 placeholder-gray-400 focus:outline-none focus:border-[var(--color-brand-accent-pink)] transition-all duration-200"
              />
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-16 text-gray-400 gap-2 text-xs font-semibold">
              <Loader2 size={14} className="animate-spin" /> Loading...
            </div>
          ) : activeTab === "requests" ? (
            <div className="flex flex-col gap-6">
              <section>
                <h3 className="text-[11px] font-bold uppercase text-gray-400 mb-3">Received</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {incoming.length === 0
                    ? empty("No pending requests")
                    : incoming.map((r) => (
                        <div key={r.id} className={cardClass}>
                          <Person person={r.user} />
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() => accept(r)}
                              aria-label={`Accept request from ${r.user.name}`}
                              className="p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-100 cursor-pointer"
                            >
                              <Check size={14} strokeWidth={2.5} />
                            </button>
                            <button
                              onClick={() => decline(r)}
                              aria-label={`Decline request from ${r.user.name}`}
                              className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-100 cursor-pointer"
                            >
                              <X size={14} strokeWidth={2.5} />
                            </button>
                          </div>
                        </div>
                      ))}
                </div>
              </section>
              <section>
                <h3 className="text-[11px] font-bold uppercase text-gray-400 mb-3">Sent</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {outgoing.length === 0
                    ? empty("No sent requests")
                    : outgoing.map((r) => (
                        <div key={r.id} className={cardClass}>
                          <Person person={r.user} />
                          <button onClick={() => cancel(r)} className={smallButton}>
                            Cancel
                          </button>
                        </div>
                      ))}
                </div>
              </section>
            </div>
          ) : activeTab === "blocked" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {blocked.length === 0
                ? empty("You haven't blocked anyone")
                : blocked.map((u) => (
                    <div key={u.id} className={cardClass}>
                      <Person person={u} />
                      <button onClick={() => unblock(u)} className={smallButton}>
                        Unblock
                      </button>
                    </div>
                  ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredFriends.length === 0
                ? empty(friends.length === 0 ? "No friends yet. Use Add Friend to find people." : "No friends match your search")
                : filteredFriends.map((f) => (
                    <div key={f.id} className={`${cardClass} flex-col items-stretch`}>
                      <div className="flex items-center justify-between gap-3">
                        <Person person={f} />
                        <button
                          onClick={() => router.push(`/chat?userId=${f.id}`)}
                          aria-label={`Message ${f.name}`}
                          className="p-2.5 rounded-xl bg-[var(--color-brand-accent-pink-light)]/20 hover:bg-[var(--color-brand-accent-pink-light)]/40 text-[var(--color-brand-accent-pink)] border border-[var(--color-brand-accent-pink-light)]/10 flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <MessageSquare size={14} strokeWidth={2.5} />
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => remove(f)} className={smallButton}>
                          Remove
                        </button>
                        <button onClick={() => block(f)} className={smallButton}>
                          Block
                        </button>
                      </div>
                    </div>
                  ))}
            </div>
          )}
        </div>
      </div>

      <Modal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setModalSearchQuery("");
          setModalSearchResults([]);
        }}
        title="Add Friend"
        size="md"
      >
        <div className="flex flex-col gap-4">
          <p className="text-[11px] text-gray-400 leading-relaxed font-semibold">
            Search by name or username, then send a friend request.
          </p>
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
            <input
              type="text"
              aria-label="Search users"
              placeholder="Search by name or @username (2+ characters)..."
              value={modalSearchQuery}
              onChange={(e) => setModalSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-150 dark:border-zinc-800/60 text-xs text-zinc-800 dark:text-zinc-100 focus:outline-none focus:border-[var(--color-brand-accent-pink)] transition-all duration-200"
            />
          </div>

          <div className="mt-2 space-y-2.5 max-h-[300px] overflow-y-auto">
            {modalSearching ? (
              <div className="flex items-center justify-center py-8 text-gray-400 gap-2 font-semibold text-xs">
                <Loader2 size={14} className="animate-spin text-[var(--color-brand-accent-pink)]" />
                <span>Searching...</span>
              </div>
            ) : modalSearchQuery.trim().length < 2 ? (
              <div className="text-center py-8 text-[11px] text-gray-400 font-semibold">Type at least 2 characters.</div>
            ) : modalSearchResults.length === 0 ? (
              <div className="text-center py-8 text-[11px] text-gray-400 font-semibold">No users found.</div>
            ) : (
              modalSearchResults.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between p-3.5 bg-zinc-50 dark:bg-zinc-800/30 border border-zinc-150 dark:border-zinc-800/60 rounded-2xl"
                >
                  <Person person={u} />
                  {u.relationship === "friend" ? (
                    <span className="text-[10px] font-bold text-[var(--color-brand-accent-pink)] px-3 py-1">Friends</span>
                  ) : u.relationship === "request_sent" ? (
                    <span className="text-[10px] font-bold text-gray-400 px-3 py-1">Request sent</span>
                  ) : u.relationship === "request_received" ? (
                    <button
                      onClick={() => act(() => api.post(`/friends/requests/${u.requestId}/accept`), `You and ${u.name} are now friends`)}
                      className="px-3.5 py-1.5 bg-emerald-50 text-emerald-600 border border-emerald-100 font-bold text-[10px] rounded-xl cursor-pointer"
                    >
                      ACCEPT
                    </button>
                  ) : (
                    <button
                      onClick={() => sendRequest(u)}
                      className="px-3.5 py-1.5 bg-[var(--color-brand-accent-pink-light)]/20 hover:bg-[var(--color-brand-accent-pink-light)]/40 text-[var(--color-brand-accent-pink)] border border-[var(--color-brand-accent-pink-light)]/10 font-bold text-[10px] rounded-xl cursor-pointer"
                    >
                      ADD
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default Friends;
