/* eslint-disable */
"use client";

import React, { useState, useEffect, useRef } from "react";
import { Search, MessageSquare, Plus, Send, Phone, Video, Info, Users, Clock, Calendar, X, VideoOff, Sparkles, Paperclip, Mic, Square, LayoutGrid, Star, Pin, Timer } from "lucide-react";
import { useAuth } from "../../../context/AuthContext";
import api from "../../../utils/api";
import Avatar from "../../../components/Avatar";
import EmptyState from "../../../components/EmptyState";
import Button from "../../../components/Button";
import Modal from "../../../components/Modal";
import { toast } from "react-hot-toast";
import { useTheme } from "../../../context/ThemeContext";
import { useSocket } from "../../../context/SocketContext";
import { useCalls } from "../../../components/CallManager";
import AmbientEffects from "../../../components/AmbientEffects";
import AiAssistModal from "../../../components/AiAssistModal";
import NewGroupModal from "../../../components/NewGroupModal";
import GroupInfoModal from "../../../components/GroupInfoModal";
import MessageSearchModal from "../../../components/MessageSearchModal";
import AttachmentView from "../../../components/AttachmentView";
import SharedMediaModal from "../../../components/SharedMediaModal";
import ForwardModal from "../../../components/ForwardModal";
import StarredModal from "../../../components/StarredModal";
import PinnedModal from "../../../components/PinnedModal";
import DisappearingModal from "../../../components/DisappearingModal";
import PollModal from "../../../components/PollModal";
import PollView from "../../../components/PollView";
import { formatBytes } from "../../../utils/attachmentUrls";
import { loadDraft, saveDraft } from "../../../utils/drafts";

const REACTION_CHOICES = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

const newClientId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

// Pending (unconfirmed) messages stay at the bottom; confirmed ones follow server order.
const sortMessages = (list) =>
  [...list].sort((a, b) => {
    const ap = Boolean(a.sending || a.failed);
    const bp = Boolean(b.sending || b.failed);
    if (ap !== bp) return ap ? 1 : -1;
    const d = new Date(a.createdAt) - new Date(b.createdAt);
    return d || String(a.id).localeCompare(String(b.id));
  });

// Insert or update a message. Matches by server id first, then by the client idempotency key,
// so an optimistic message is replaced (never duplicated) when the server confirms it.
const mergeMessage = (list, msg) => {
  let index = list.findIndex((m) => m.id === msg.id);
  if (index === -1 && msg.clientId) index = list.findIndex((m) => m.clientId === msg.clientId);
  if (index === -1) return sortMessages([...list, msg]);
  const next = [...list];
  next[index] = { ...list[index], ...msg, sending: false, failed: false };
  return sortMessages(next);
};

const Chat = () => {
  const { user } = useAuth();
  const { themeMode, activeEmotion, setActiveEmotion, updateEmotion, lockedTheme } = useTheme();
  
  const [conversations, setConversations] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [inputText, setInputText] = useState("");
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [peerReadAt, setPeerReadAt] = useState({});
  const [replyingTo, setReplyingTo] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [draftTick, setDraftTick] = useState(0); // re-renders the chat list when a draft changes
  const [pollOpen, setPollOpen] = useState(false);
  const [disappearOpen, setDisappearOpen] = useState(false);
  const [pins, setPins] = useState([]);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [starredIds, setStarredIds] = useState(new Set());
  const [starredOpen, setStarredOpen] = useState(false);
  const [forwardMsg, setForwardMsg] = useState(null);
  const [pendingFiles, setPendingFiles] = useState([]); // { localId, name, size, status, progress, attachment }
  const [dragging, setDragging] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef(null);
  const recordTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTarget, setAiTarget] = useState(null);
  const userRef = useRef(user);
  userRef.current = user;
  const pendingRef = useRef(new Map()); // clientId -> payload awaiting server ACK
  const lastSeenRef = useRef(new Date().toISOString());
  const typingTimerRef = useRef(null);
  const lastTypingSentRef = useRef(0);
  
  // User Search Modal States
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Message Scheduling States
  const [isScheduleMsgOpen, setIsScheduleMsgOpen] = useState(false);
  const [scheduledMsgText, setScheduledMsgText] = useState("");
  const [scheduledMsgTime, setScheduledMsgTime] = useState("");

  // Call Modal / Overlay States
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  const [scheduledCallTitle, setScheduledCallTitle] = useState("");
  const [scheduledCallType, setScheduledCallType] = useState("video");
  const [scheduledCallTime, setScheduledCallTime] = useState("");

  const [incomingCall, setIncomingCall] = useState(null);

  // Scheduled Items Drawer State
  const [isScheduledDrawerOpen, setIsScheduledDrawerOpen] = useState(false);
  const [scheduledMessages, setScheduledMessages] = useState([]);
  const [scheduledCalls, setScheduledCalls] = useState([]);

  // Fetch Scheduled messages & calls
  const fetchScheduledItems = async (conversationId) => {
    if (!conversationId) return;
    try {
      const [msgRes, callRes] = await Promise.all([
        api.get(`/chat/scheduled-messages/${conversationId}`),
        api.get(`/chat/scheduled-calls/${conversationId}`)
      ]);
      if (msgRes.data.success) {
        setScheduledMessages(msgRes.data.scheduledMessages);
      }
      if (callRes.data.success) {
        setScheduledCalls(callRes.data.scheduledCalls);
      }
    } catch (err) {
      console.error("❌ Error fetching scheduled items:", err);
    }
  };

  // Sync scheduled items
  useEffect(() => {
    if (activeChat && activeChat.id) {
      fetchScheduledItems(activeChat.id);
    } else {
      setScheduledMessages([]);
      setScheduledCalls([]);
    }
  }, [activeChat, isScheduledDrawerOpen]);

  const formatDuration = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const { send: socketSend, isOpen: socketIsOpen, subscribe, subscribeOpen, connectionState } = useSocket();
  const { startCall, callsAvailable } = useCalls();
  const activeChatRef = useRef(activeChat);
  const messagesEndRef = useRef(null);

  // Keep activeChat ref updated for WebSocket listener closures and persist state
  useEffect(() => {
    activeChatRef.current = activeChat;
    if (typeof window !== "undefined") {
      if (activeChat) {
        localStorage.setItem("blink_active_chat", JSON.stringify(activeChat));
      } else {
        localStorage.removeItem("blink_active_chat");
      }
    }
  }, [activeChat]);

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Fetch initial conversations list
  const fetchConversations = async () => {
    try {
      const res = await api.get("/chat/conversations");
      if (res.data.success) {
        setConversations(res.data.conversations);
        return res.data.conversations;
      }
    } catch (err) {
      console.error("❌ [CLIENT] Error fetching conversations:", err);
    }
    return [];
  };

  useEffect(() => {
    const initializeChat = async () => {
      const fetched = await fetchConversations();
      let initialized = false;

      if (typeof window !== "undefined") {
        const urlParams = new URLSearchParams(window.location.search);
        const startUserId = urlParams.get("userId");
        if (startUserId) {
          const existing = fetched.find((c) => c.user.id === startUserId);
          if (existing) {
            setActiveChat(existing);
            initialized = true;
          } else {
            try {
              const res = await api.get(`/users/profile/${startUserId}`);
              if (res.data.success) {
                const selectedUser = res.data.user;
                setActiveChat({
                  id: null,
                  user: {
                    id: selectedUser.id,
                    name: selectedUser.name,
                    username: selectedUser.username,
                    status: "offline",
                    profileImage: selectedUser.avatar || "",
                  },
                  lastMessage: "",
                  updatedAt: new Date().toISOString(),
                });
                initialized = true;
              }
            } catch (err) {
              console.error("Failed to start chat from url params:", err);
            }
          }
          // Clear query param
          window.history.replaceState({}, document.title, window.location.pathname);
        }

        if (!initialized) {
          const savedChat = localStorage.getItem("blink_active_chat");
          if (savedChat) {
            try {
              const parsed = JSON.parse(savedChat);
              if (parsed && parsed.id) {
                const updated = fetched.find((c) => c.id === parsed.id);
                if (updated) {
                  setActiveChat(updated);
                }
              } else if (parsed) {
                setActiveChat(parsed);
              }
            } catch (e) {
              console.error("Error restoring active chat:", e);
            }
          }
        }
      }
    };
    initializeChat();
  }, []);

  // Fetch conversation messages when active chat changes
  useEffect(() => {
    if (activeChat && activeChat.id) {
      const fetchMessages = async () => {
        setLoadingMessages(true);
        try {
          const res = await api.get(`/chat/messages/${activeChat.id}`, { params: { limit: 50 } });
          if (res.data.success) {
            setMessages(res.data.messages);
            setNextCursor(res.data.nextCursor || null);
            setStarredIds(new Set(res.data.starredIds || []));
            loadPins(activeChat.id);
            markActiveRead(activeChat.id);
          }
        } catch (err) {
          console.error("❌ [CLIENT] Error fetching messages:", err);
          toast.error("Failed to load message history");
        } finally {
          setLoadingMessages(false);
        }
      };

      const fetchInitialEmotion = async () => {
        try {
          const res = await api.get(`/chat/conversation/${activeChat.id}/emotion`);
          if (res.data.success) {
            updateEmotion(res.data.emotion, res.data.confidence);
          }
        } catch (err) {
          console.error("Error fetching conversation emotion:", err);
        }
      };

      fetchMessages();
      fetchInitialEmotion();
    } else {
      setMessages([]);
      setNextCursor(null);
      setActiveEmotion("friendly");
    }
    setReplyingTo(null);
    setEditingId(null);
    setPeerTyping(false);
    setPins([]);
    setInputText(loadDraft(activeChat?.id));
  }, [activeChat?.id, activeChat?.user?.id]);

  const loadPins = async (conversationId) => {
    try {
      const res = await api.get(`/chat/conversation/${conversationId}/pins`);
      if (activeChatRef.current?.id === conversationId) setPins(res.data.pins || []);
    } catch {
      /* the pinned bar is optional */
    }
  };

  const togglePin = async (msg, pinned) => {
    try {
      await api.post(`/chat/message/${msg.id}/pin`, { pinned });
      loadPins(msg.conversationId);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the pin");
    }
  };

  const votePoll = async (msg, optionIds) => {
    try {
      const res = await api.post(`/chat/poll/${msg.poll.id}/vote`, { optionIds });
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, poll: res.data.poll } : m)));
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not record your vote");
    }
  };

  const closePoll = async (msg) => {
    try {
      const res = await api.post(`/chat/poll/${msg.poll.id}/close`);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, poll: res.data.poll } : m)));
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not close the poll");
    }
  };

  const toggleStar = async (msg) => {
    const next = !starredIds.has(msg.id);
    setStarredIds((prev) => {
      const copy = new Set(prev);
      next ? copy.add(msg.id) : copy.delete(msg.id);
      return copy;
    });
    try {
      await api.post(`/chat/message/${msg.id}/star`, { starred: next });
    } catch (err) {
      setStarredIds((prev) => {
        const copy = new Set(prev);
        next ? copy.delete(msg.id) : copy.add(msg.id);
        return copy;
      });
      toast.error(err.response?.data?.message || "Could not update the star");
    }
  };

  // Tell the server (and the sender) that the active conversation has been read.
  const markActiveRead = (conversationId) => {
    if (!conversationId || document.visibilityState !== "visible") return;
    setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c)));
    if (!socketSend({ type: "MARK_READ", payload: { conversationId } })) {
      api.post(`/chat/conversation/${conversationId}/read`).catch(() => {});
    }
  };

  useEffect(() => {
    const onFocus = () => markActiveRead(activeChatRef.current?.id);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  const loadOlderMessages = async () => {
    if (!activeChat?.id || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.get(`/chat/messages/${activeChat.id}`, { params: { limit: 50, cursor: nextCursor } });
      if (res.data.success) {
        setMessages((prev) => res.data.messages.reduce(mergeMessage, prev));
        setNextCursor(res.data.nextCursor || null);
      }
    } catch (err) {
      toast.error("Failed to load earlier messages");
    } finally {
      setLoadingOlder(false);
    }
  };

  // Keep what the user is typing, per conversation, so switching chats or reloading does not lose it.
  useEffect(() => {
    if (!activeChat?.id || editingId) return undefined;
    const timer = setTimeout(() => {
      saveDraft(activeChat.id, inputText);
      setDraftTick((n) => n + 1);
    }, 400);
    return () => clearTimeout(timer);
  }, [inputText, activeChat?.id, editingId]);

  // Hide messages whose timer has run out even if the server's cleanup event is late.
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setMessages((prev) => (prev.some((m) => m.expiresAt && new Date(m.expiresAt) <= now) ? prev.filter((m) => !(m.expiresAt && new Date(m.expiresAt) <= now)) : prev));
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // Realtime events arrive through the shared socket (see SocketContext).
  useEffect(() => {
    let hasOpenedBefore = false;

    const recoverMissed = async () => {
      try {
        // Step back 60 s to absorb clock skew; merging by id makes the overlap harmless.
        const since = new Date(new Date(lastSeenRef.current).getTime() - 60000).toISOString();
        const res = await api.get("/chat/sync", { params: { since } });
        if (res.data.success) {
          const chatId = activeChatRef.current?.id;
          setMessages((prev) => res.data.messages.filter((m) => m.conversationId === chatId).reduce(mergeMessage, prev));
          fetchConversations();
          if (res.data.truncated) toast("Some older messages may be missing. Reopen the chat to reload.", { icon: "ℹ" });
        }
      } catch (err) {
        console.error("Failed to recover missed messages:", err);
      }
    };

    const handleEvent = (data) => {
      lastSeenRef.current = new Date().toISOString();
      const current = activeChatRef.current;

      switch (data.type) {
        case "NEW_MESSAGE": {
          const newMsg = data.payload;
          const isActive = current && current.id === newMsg.conversationId;
          const fromMe = newMsg.senderId === userRef.current?.id;

          if (isActive) {
            setMessages((prev) => mergeMessage(prev, newMsg));
            if (!fromMe) markActiveRead(newMsg.conversationId);
          }

          setConversations((prev) => {
            const index = prev.findIndex((c) => c.id === newMsg.conversationId);
            if (index === -1) {
              fetchConversations();
              return prev;
            }
            const updated = {
              ...prev[index],
              lastMessage: newMsg.deleted ? "Message deleted" : newMsg.text || "📎 Attachment",
              updatedAt: newMsg.createdAt,
              unread: !isActive && !fromMe ? (prev[index].unread || 0) + 1 : prev[index].unread || 0,
            };
            return [updated, ...prev.filter((_, i) => i !== index)];
          });
          break;
        }
        case "ACK": {
          const { clientId, message } = data.payload;
          pendingRef.current.delete(clientId);
          setMessages((prev) => mergeMessage(prev, message));
          break;
        }
        case "ERROR": {
          const { clientId, message } = data;
          if (clientId) {
            pendingRef.current.delete(clientId);
            setMessages((prev) => prev.map((m) => (m.clientId === clientId ? { ...m, sending: false, failed: true } : m)));
          }
          toast.error(message || "Something went wrong");
          break;
        }
        case "MESSAGE_UPDATED":
        case "MESSAGE_DELETED":
          if (current && current.id === data.payload.conversationId) {
            setMessages((prev) => mergeMessage(prev, data.payload));
          }
          break;
        case "REACTION_UPDATED":
          if (current && current.id === data.payload.conversationId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === data.payload.messageId ? { ...m, reactions: data.payload.reactions } : m))
            );
          }
          break;
        case "TYPING":
          if (current && current.id === data.payload.conversationId) {
            setPeerTyping(data.payload.isTyping);
            clearTimeout(typingTimerRef.current);
            if (data.payload.isTyping) typingTimerRef.current = setTimeout(() => setPeerTyping(false), 4000);
          }
          break;
        case "READ":
          setPeerReadAt((prev) => ({ ...prev, [data.payload.conversationId]: data.payload.lastReadAt }));
          break;
        case "EMOTION_UPDATE": {
          const { conversationId, emotion, confidence } = data.payload;
          if (current && current.id === conversationId) updateEmotion(emotion, confidence);
          break;
        }
        case "POLL_UPDATED":
          if (activeChatRef.current?.id === data.payload.conversationId) {
            setMessages((prev) => prev.map((m) => (m.id === data.payload.messageId ? { ...m, poll: data.payload.poll } : m)));
          }
          break;
        case "MESSAGES_EXPIRED":
          if (activeChatRef.current?.id === data.payload.conversationId) {
            const gone = new Set(data.payload.messageIds);
            setMessages((prev) => prev.filter((m) => !gone.has(m.id)));
          }
          fetchConversations();
          break;
        case "CONVERSATION_SETTINGS": {
          const { conversationId, disappearAfterSeconds } = data.payload;
          setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, disappearAfterSeconds } : c)));
          setActiveChat((prev) => (prev?.id === conversationId ? { ...prev, disappearAfterSeconds } : prev));
          break;
        }
        case "PIN_UPDATED":
          if (activeChatRef.current?.id === data.payload.conversationId) loadPins(data.payload.conversationId);
          break;
        case "GROUP_UPDATED":
          fetchConversations();
          break;
        case "GROUP_REMOVED":
          setConversations((prev) => prev.filter((c) => c.id !== data.payload.conversationId));
          if (activeChatRef.current?.id === data.payload.conversationId) {
            setActiveChat(null);
            toast("You are no longer in that group", { icon: "ℹ" });
          }
          break;
        case "NOTIFICATION":
          toast(data.payload.title, { icon: "🔔" });
          break;
        case "CALL_STARTED": {
          const callData = data.payload;
          toast(`Scheduled call reminder: "${callData.title}" from ${callData.hostName}`, { duration: 8000, icon: "📞" });
          setIncomingCall(callData);
          break;
        }
        default:
          break;
      }
    };

    const unsubscribe = subscribe(handleEvent);
    const unsubscribeOpen = subscribeOpen((isReconnect) => {
      if (isReconnect || hasOpenedBefore) recoverMissed();
      hasOpenedBefore = true;
      // Messages sent but never acknowledged are re-sent. The idempotency key prevents duplicates.
      for (const payload of pendingRef.current.values()) socketSend({ type: "SEND_MESSAGE", payload });
    });

    return () => {
      unsubscribe();
      unsubscribeOpen();
      clearTimeout(typingTimerRef.current);
    };
  }, []);

  // Handle User Search for starting new conversation
  useEffect(() => {
    if (!userSearchQuery.trim()) {
      setSearchResults([]);
      return;
    }

    const delayDebounce = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.get(`/users/search?q=${encodeURIComponent(userSearchQuery)}`);
        if (res.data.success) {
          setSearchResults(res.data.users);
        }
      } catch (err) {
        console.error("❌ [CLIENT] User search error:", err);
      } finally {
        setSearching(false);
      }
    }, 400);

    return () => clearTimeout(delayDebounce);
  }, [userSearchQuery]);

  // Filter conversations in sidebar
  const filteredChats = conversations.filter(
    (chat) =>
      chat.user.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      chat.user.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const markFailed = (clientId) =>
    setMessages((prev) => prev.map((m) => (m.clientId === clientId ? { ...m, sending: false, failed: true } : m)));

  const sendViaRest = async (payload) => {
    try {
      const res = await api.post("/chat/message", payload);
      if (res.data.success) {
        pendingRef.current.delete(payload.clientId);
        setMessages((prev) => mergeMessage(prev, res.data.newMessage));
      }
    } catch (err) {
      pendingRef.current.delete(payload.clientId);
      markFailed(payload.clientId);
      toast.error(err.response?.data?.message || "Failed to send message");
    }
  };

  // Send over the socket when open (acknowledged by ACK), otherwise fall back to REST.
  const dispatchSend = (payload) => {
    if (socketIsOpen()) {
      pendingRef.current.set(payload.clientId, payload);
      socketSend({ type: "SEND_MESSAGE", payload });
      setTimeout(() => {
        // No ACK after 15 s: show it as failed. A later ACK still resolves it.
        if (pendingRef.current.has(payload.clientId)) markFailed(payload.clientId);
      }, 15000);
    } else {
      sendViaRest(payload);
    }
  };

  const retryMessage = (msg) => {
    setMessages((prev) => prev.map((m) => (m.clientId === msg.clientId ? { ...m, sending: true, failed: false } : m)));
    dispatchSend({
      conversationId: msg.conversationId,
      text: msg.text,
      clientId: msg.clientId,
      replyToId: msg.replyTo?.id,
      ...(msg.attachments?.length ? { attachmentIds: msg.attachments.map((a) => a.id) } : {}),
    });
  };

  const emitTyping = () => {
    if (!activeChat?.id || !socketIsOpen()) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2000) return; // at most one event per 2 s
    lastTypingSentRef.current = now;
    socketSend({ type: "TYPING", payload: { conversationId: activeChat.id, isTyping: true } });
  };

  const handleInputChange = (e) => {
    setInputText(e.target.value);
    if (e.target.value && !editingId) emitTyping();
  };

  const startEditing = (msg) => {
    setEditingId(msg.id);
    setReplyingTo(null);
    setInputText(msg.text);
  };

  const cancelComposerMode = () => {
    setEditingId(null);
    setReplyingTo(null);
    setInputText("");
  };

  const handleDeleteMessage = async (msg) => {
    if (!window.confirm("Delete this message for everyone?")) return;
    try {
      const res = await api.delete(`/chat/message/${msg.id}`);
      if (res.data.success) setMessages((prev) => mergeMessage(prev, res.data.message));
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to delete message");
    }
  };

  const handleReact = async (msg, emoji) => {
    try {
      const res = await api.post(`/chat/message/${msg.id}/reactions`, { emoji });
      if (res.data.success) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, reactions: res.data.reactions } : m)));
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to react");
    }
  };

  // ---- Attachments -------------------------------------------------------------------------
  const MAX_FILES = 5;

  const uploadFile = async (file, { voice = false } = {}) => {
    const localId = newClientId();
    if (file.size > 50 * 1024 * 1024) {
      toast.error(`${file.name || "That file"} is too large (limit 50 MB).`);
      return;
    }
    setPendingFiles((prev) => [...prev, { localId, name: file.name || "recording", size: file.size, status: "uploading", progress: 0 }]);
    try {
      const res = await api.post("/attachments", file, {
        headers: {
          "Content-Type": "application/octet-stream",
          "X-File-Name": encodeURIComponent(file.name || "voice-message"),
          ...(voice ? { "X-Upload-Kind": "voice" } : {}),
        },
        onUploadProgress: (e) => {
          const progress = e.total ? Math.round((e.loaded / e.total) * 100) : 0;
          setPendingFiles((prev) => prev.map((f) => (f.localId === localId ? { ...f, progress } : f)));
        },
      });
      setPendingFiles((prev) => prev.map((f) => (f.localId === localId ? { ...f, status: "ready", progress: 100, attachment: res.data.attachment } : f)));
    } catch (err) {
      setPendingFiles((prev) => prev.filter((f) => f.localId !== localId));
      toast.error(err.response?.data?.message || `Could not upload ${file.name || "the file"}`);
    }
  };

  const addFiles = (fileList) => {
    if (!activeChat?.id) {
      toast.error("Open a conversation first");
      return;
    }
    const files = Array.from(fileList || []);
    const room = MAX_FILES - pendingFiles.length;
    if (files.length > room) toast.error(`You can attach up to ${MAX_FILES} files per message.`);
    files.slice(0, Math.max(0, room)).forEach((f) => uploadFile(f));
  };

  const removePendingFile = (f) => {
    setPendingFiles((prev) => prev.filter((x) => x.localId !== f.localId));
    if (f.attachment) api.delete(`/attachments/${f.attachment.id}`).catch(() => {});
  };

  const startRecording = async () => {
    if (!activeChat?.id) return toast.error("Open a conversation first");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return toast.error("Voice messages are not supported in this browser");
    if (pendingFiles.length >= MAX_FILES) return toast.error(`You can attach up to ${MAX_FILES} files per message.`);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(recordTimerRef.current);
        setRecording(false);
        if (recorder.cancelled || chunks.length === 0) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        uploadFile(new File([blob], "voice-message", { type: blob.type }), { voice: true });
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecordSeconds(0);
      setRecording(true);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((sec) => {
          if (sec + 1 >= 300) recorder.state === "recording" && recorder.stop(); // 5 minute cap
          return sec + 1;
        });
      }, 1000);
    } catch (err) {
      toast.error(err.name === "NotAllowedError" ? "Microphone access is blocked. Allow it in your browser settings." : "Could not start recording");
    }
  };

  const stopRecording = (cancel = false) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    recorder.cancelled = cancel;
    recorder.stop();
  };

  const uploading = pendingFiles.some((f) => f.status === "uploading");
  const readyAttachments = pendingFiles.filter((f) => f.status === "ready").map((f) => f.attachment);

  // Send message submit handler
  const handleSendMessage = async (e) => {
    e.preventDefault();
    const messageText = inputText.trim();
    if ((!messageText && readyAttachments.length === 0) || !activeChat) return;
    if (uploading) {
      toast("Wait for the upload to finish", { icon: "ℹ" });
      return;
    }

    // Editing an existing message
    if (editingId) {
      try {
        const res = await api.patch(`/chat/message/${editingId}`, { text: messageText });
        if (res.data.success) setMessages((prev) => mergeMessage(prev, res.data.message));
        cancelComposerMode();
      } catch (err) {
        toast.error(err.response?.data?.message || "Failed to edit message");
      }
      return;
    }

    const clientId = newClientId();
    const replyTarget = replyingTo;
    const attachments = readyAttachments;
    setInputText("");
    setReplyingTo(null);
    setPendingFiles([]);

    if (activeChat.id) {
      const payload = {
        conversationId: activeChat.id,
        text: messageText,
        clientId,
        ...(replyTarget ? { replyToId: replyTarget.id } : {}),
        ...(attachments.length ? { attachmentIds: attachments.map((a) => a.id) } : {}),
      };
      setMessages((prev) =>
        mergeMessage(prev, {
          id: `opt-${clientId}`,
          clientId,
          conversationId: activeChat.id,
          senderId: user.id,
          text: messageText,
          createdAt: new Date().toISOString(),
          sender: { id: user.id, name: user.name, username: user.username },
          replyTo: replyTarget
            ? { id: replyTarget.id, senderName: replyTarget.sender?.name, text: replyTarget.text.slice(0, 200) }
            : null,
          reactions: [],
          attachments,
          sending: true,
        })
      );
      dispatchSend(payload);
      return;
    }

    // Starting a brand new conversation
    try {
      const res = await api.post("/chat/message", { recipientId: activeChat.user.id, text: messageText, clientId, ...(attachments.length ? { attachmentIds: attachments.map((a) => a.id) } : {}) });
      if (res.data.success) {
        const { newMessage } = res.data;
        await fetchConversations();
        setActiveChat({
          id: newMessage.conversationId,
          user: activeChat.user,
          lastMessage: newMessage.text,
          updatedAt: newMessage.createdAt,
        });
      }
    } catch (err) {
      console.error("❌ [CLIENT] Error initializing new chat:", err);
      setInputText(messageText);
      toast.error(err.response?.data?.message || "Failed to start new conversation");
    }
  };

  const handleStartChatWithUser = (selectedUser) => {
    setIsSearchOpen(false);
    setUserSearchQuery("");
    setSearchResults([]);

    // Check if conversation already exists with this user
    const existing = conversations.find((c) => c.user.id === selectedUser.id);
    if (existing) {
      setActiveChat(existing);
    } else {
      // Pending conversation setup
      setActiveChat({
        id: null,
        user: {
          id: selectedUser.id,
          name: selectedUser.name,
          username: selectedUser.username,
          status: "offline",
          profileImage: selectedUser.profileImage || "",
        },
        lastMessage: "",
        updatedAt: new Date().toISOString(),
      });
    }
  };

  return (
    <div className="flex-1 flex h-full overflow-hidden p-6 pr-8 gap-6">
      {/* Left Section: Chat List Window */}
      <div className="w-80 flex flex-col h-full bg-white dark:bg-zinc-900/60 backdrop-blur-md rounded-[24px] border border-zinc-150 dark:border-zinc-800/60 shadow-[0_4px_20px_rgba(0,0,0,0.015)] overflow-hidden">
        {/* Search & Header */}
        <div className="p-4.5 border-b border-zinc-100 dark:border-zinc-800/80 bg-white dark:bg-zinc-900/40 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h1 className="text-sm font-bold text-zinc-850 dark:text-zinc-200 tracking-tight">Messages</h1>
            <div className="flex items-center gap-2">
            <button
              onClick={() => setStarredOpen(true)}
              aria-label="Starred messages"
              title="Starred messages"
              className="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-500 flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer"
            >
              <Star size={14} strokeWidth={2.5} />
            </button>
            <button
              onClick={() => setMsgSearchOpen(true)}
              aria-label="Search messages"
              title="Search messages"
              className="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-500 flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer"
            >
              <Search size={14} strokeWidth={2.5} />
            </button>
            <button
              onClick={() => setIsSearchOpen(true)}
              className="w-8 h-8 rounded-full bg-[var(--color-brand-accent-pink-light)]/40 hover:bg-[var(--color-brand-accent-pink-light)]/60 text-[var(--color-brand-accent-pink)] flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer"
            >
              <Plus size={15} strokeWidth={2.5} />
            </button>
            <button
              onClick={() => setNewGroupOpen(true)}
              aria-label="New group"
              title="New group"
              className="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-500 flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer"
            >
              <Users size={14} strokeWidth={2.5} />
            </button>
            </div>
          </div>
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
              size={13}
            />
            <input
              type="text"
              placeholder="Search chats..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-2xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-150 dark:border-zinc-800/60 text-xs text-zinc-800 dark:text-zinc-100 placeholder-gray-400 focus:outline-none focus:border-[var(--color-brand-accent-pink)] focus:ring-1 focus:ring-[var(--color-brand-accent-pink)]/20 transition-all duration-200"
            />
          </div>
        </div>

        {/* Chat List Scrollable */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1 bg-white dark:bg-zinc-900/10">
          {filteredChats.length === 0 ? (
            <div className="text-center text-xs text-gray-400 py-12 font-medium">
              No chats found
            </div>
          ) : (
            filteredChats.map((chat) => (
              <div
                key={chat.id}
                onClick={() => setActiveChat(chat)}
                className={`flex items-center justify-between p-3 rounded-2xl cursor-pointer transition-all duration-200 border border-transparent select-none ${
                  activeChat?.id === chat.id
                    ? "bg-[var(--color-brand-accent-pink-light)]/20 shadow-[0_2px_10px_rgba(238,147,179,0.05)] border-[var(--color-brand-accent-pink-light)]/10"
                    : "bg-transparent hover:bg-zinc-50/50 dark:hover:bg-zinc-800/30"
                }`}
              >
                <div className="flex items-center gap-3 overflow-hidden">
                  <Avatar
                    src={chat.user.profileImage}
                    username={chat.user.name}
                    status={chat.user.status}
                    size="md"
                    className="rounded-full"
                  />
                  <div className="overflow-hidden">
                    <h4 className={`text-xs font-semibold truncate ${
                      activeChat?.id === chat.id ? "text-[var(--color-brand-accent-pink)]" : "text-zinc-800 dark:text-zinc-200"
                    }`}>
                      {chat.user.name}
                    </h4>
                    <p className="text-[10px] text-gray-400 dark:text-zinc-500 truncate mt-0.5 font-medium">
                      {(() => {
                        const draft = chat.id !== activeChat?.id ? loadDraft(chat.id) : "";
                        return draft ? (
                          <>
                            <span className="text-[var(--color-brand-accent-pink)] font-bold">Draft: </span>
                            {draft}
                          </>
                        ) : (
                          chat.lastMessage
                        );
                      })()}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="text-[9px] font-bold text-gray-400">
                    {new Date(chat.updatedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {chat.unread > 0 && (
                    <span className="w-4 h-4 rounded-full bg-[var(--color-brand-accent-pink)] text-[8px] font-bold text-white flex items-center justify-center shadow-sm shadow-pink-500/10">
                      {chat.unread}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right Section: Active Chat Window or Welcome Dialog */}
      <div className="flex-grow flex flex-col h-full justify-center">
        {activeChat ? (
          <div className="flex-1 flex h-full relative overflow-hidden">
            <div className={`flex-grow flex flex-col h-full bg-white dark:bg-zinc-900/60 backdrop-blur-md rounded-[24px] border border-zinc-150 dark:border-zinc-800/60 shadow-[0_4px_20px_rgba(0,0,0,0.015)] overflow-hidden transition-all duration-300 ${
              isScheduledDrawerOpen ? "mr-72" : ""
            }`}>
              {/* Chat header panel */}
              <div className="px-6 py-3.5 border-b border-zinc-100 dark:border-zinc-800/80 bg-white dark:bg-zinc-900/40 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Avatar
                    src={activeChat.user.profileImage}
                    username={activeChat.user.name}
                    status={activeChat.user.status}
                    size="md"
                    className="rounded-full"
                  />
                  <div>
                    <h3 className="text-xs font-bold text-zinc-800 dark:text-zinc-200 leading-none">
                      {activeChat.user.name}
                    </h3>
                    <span className="text-[9px] font-bold text-gray-400 dark:text-zinc-500 mt-1 block">
                      @{activeChat.user.username} • {activeChat.user.status}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-zinc-500">
                  <button
                    onClick={() => setIsScheduledDrawerOpen(prev => !prev)}
                    className={`p-2.5 rounded-xl border transition-all duration-200 cursor-pointer flex items-center justify-center ${
                      isScheduledDrawerOpen
                        ? "bg-[var(--color-brand-accent-pink-light)]/20 text-[var(--color-brand-accent-pink)] border-[var(--color-brand-accent-pink)]"
                        : "bg-white dark:bg-zinc-900 text-zinc-400 border-zinc-200 dark:border-zinc-800/60 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95"
                    }`}
                    title="View Scheduled Messages & Calls"
                  >
                    <Calendar size={14} />
                  </button>
                  <button
                    onClick={() => {
                      setScheduledCallTitle("Sync Session");
                      setScheduledCallType("audio");
                      setIsCallModalOpen(true);
                    }}
                    className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/60 text-zinc-400 hover:text-[var(--color-brand-accent-pink)] hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center"
                    title="Voice Call / Schedule"
                  >
                    <Phone size={14} />
                  </button>
                  <button
                    onClick={() => {
                      setScheduledCallTitle("Video Sync");
                      setScheduledCallType("video");
                      setIsCallModalOpen(true);
                    }}
                    className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/60 text-zinc-400 hover:text-[var(--color-brand-accent-pink)] hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center"
                    title="Video Call / Schedule"
                  >
                    <Video size={14} />
                  </button>
                  <button
                    onClick={() => {
                      setAiTarget(null);
                      setAiOpen(true);
                    }}
                    aria-label="AI Assistant"
                    title="AI Assistant"
                    className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/60 text-zinc-400 hover:text-[var(--color-brand-accent-pink)] hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center"
                  >
                    <Sparkles size={14} />
                  </button>
                  {activeChat?.id && (
                    <button
                      onClick={() => setDisappearOpen(true)}
                      aria-label={activeChat.disappearAfterSeconds ? "Disappearing messages: on" : "Disappearing messages: off"}
                      title="Disappearing messages"
                      className={`p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/60 hover:text-[var(--color-brand-accent-pink)] hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center ${activeChat.disappearAfterSeconds ? "text-[var(--color-brand-accent-pink)]" : "text-zinc-400"}`}
                    >
                      <Timer size={14} />
                    </button>
                  )}
                  {activeChat?.id && (
                    <button
                      onClick={() => setMediaOpen(true)}
                      aria-label="Shared media"
                      title="Shared media"
                      className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/60 text-zinc-400 hover:text-[var(--color-brand-accent-pink)] hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center"
                    >
                      <LayoutGrid size={14} />
                    </button>
                  )}
                  {activeChat?.isGroup && (
                    <button
                      onClick={() => setGroupInfoOpen(true)}
                      aria-label="Group info"
                      title="Group info"
                      className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/60 text-zinc-400 hover:text-[var(--color-brand-accent-pink)] hover:bg-zinc-50 dark:hover:bg-zinc-800/40 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer flex items-center justify-center"
                    >
                      <Info size={14} />
                    </button>
                  )}
                </div>
              </div>

            {/* Messages Feed Area Wrapper (viewport-locked overlay container) */}
            <div
              className="flex-1 relative overflow-hidden flex flex-col bg-brand-surface/20"
              onDragOver={(e) => {
                if (e.dataTransfer?.types?.includes("Files")) {
                  e.preventDefault();
                  setDragging(true);
                }
              }}
              onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              {dragging && (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40 text-white text-sm font-bold border-4 border-dashed border-white/70 pointer-events-none" aria-hidden>
                  Drop files to attach
                </div>
              )}
              <AmbientEffects emotion={themeMode === "disabled" ? "none" : (themeMode === "manual" ? lockedTheme : activeEmotion)} />
              <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-transparent relative z-10 messages-feed-bg">
                {pins.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPinsOpen(true)}
                    className="sticky top-0 z-10 w-full flex items-center gap-2 text-left text-[11px] font-semibold px-3 py-2 rounded-xl bg-white/90 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-700 shadow-sm"
                    aria-label={`${pins.length} pinned ${pins.length === 1 ? "message" : "messages"}. Open list`}
                  >
                    <Pin size={12} className="shrink-0" />
                    <span className="truncate">{pins[0].text || "📎 Attachment"}</span>
                    {pins.length > 1 && <span className="shrink-0 opacity-60">+{pins.length - 1}</span>}
                  </button>
                )}
                {connectionState === "offline" && (
                  <div role="status" className="text-center text-[10px] font-bold text-amber-600 bg-amber-50 border border-amber-200 rounded-xl py-1.5">
                    Connection lost. Reconnecting... Messages you send are kept and retried.
                  </div>
                )}
                {nextCursor && !loadingMessages && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={loadOlderMessages}
                      disabled={loadingOlder}
                      className="text-[10px] font-bold text-gray-500 hover:text-gray-700 underline disabled:opacity-50"
                    >
                      {loadingOlder ? "Loading..." : "Load earlier messages"}
                    </button>
                  </div>
                )}
                {loadingMessages ? (
                  <div className="flex items-center justify-center py-20 text-xs text-gray-500 font-medium">
                    Loading message history...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="text-center text-xs text-gray-600 py-20 font-medium">
                    Send a sticker or message to start chatting!
                  </div>
                ) : (
                  (() => {
                    const lastOutgoingId = [...messages].reverse().find((m) => m.senderId === user?.id && !m.sending && !m.failed)?.id;
                    const peerRead = peerReadAt[activeChat.id] || activeChat.peerLastReadAt;
                    return messages.map((msg) => {
                      const isOutgoing = msg.senderId === user?.id;
                      const canAct = !msg.sending && !msg.failed && !msg.deleted;
                      const seen = msg.id === lastOutgoingId && peerRead && new Date(peerRead) >= new Date(msg.createdAt);
                      return (
                        <div
                          key={msg.id}
                          className={`group flex items-start gap-3 max-w-[80%] relative z-10 ${
                            isOutgoing ? "self-end flex-row-reverse" : ""
                          }`}
                        >
                          {!isOutgoing && <Avatar src={activeChat.isGroup ? "" : activeChat.user.profileImage} username={activeChat.isGroup ? (msg.sender?.name || "?") : activeChat.user.name} size="sm" className="border-2 border-[var(--color-brand-border)] rounded-full" />}
                          <div className={`flex flex-col ${isOutgoing ? "items-end" : "items-start"}`}>
                            <div
                              className={`px-4 py-2 rounded-2xl text-xs font-bold border-2 border-[var(--color-brand-border)] shadow-[2px_2px_0px_0px_var(--color-brand-border)] ${
                                isOutgoing
                                  ? "bg-brand-primary-light text-[var(--color-brand-border)] rounded-tr-sm"
                                  : "bg-brand-accent text-[var(--color-brand-border)] rounded-tl-sm"
                              } ${msg.sending ? "opacity-60" : ""} ${msg.failed ? "border-red-500" : ""}`}
                            >
                              {msg.forwarded && !msg.deleted && <span className="block text-[9px] font-bold italic opacity-60 mb-0.5">Forwarded</span>}
                              {activeChat.isGroup && !isOutgoing && (
                                <span className="block text-[9px] font-black opacity-70 mb-0.5">{msg.sender?.name}</span>
                              )}
                              {msg.replyTo && (
                                <div className="mb-1 pl-2 border-l-2 border-[var(--color-brand-border)]/50 text-[10px] font-semibold opacity-70">
                                  <span className="block">{msg.replyTo.senderName || "Message"}</span>
                                  <span className="block truncate max-w-[220px]">{msg.replyTo.deleted ? "Message deleted" : msg.replyTo.text}</span>
                                </div>
                              )}
                              {msg.deleted ? (
                                <em className="opacity-60 font-medium">Message deleted</em>
                              ) : (
                                <>
                                  {msg.poll ? (
                                    <PollView poll={msg.poll} meId={user?.id} isOwner={msg.senderId === user?.id} onVote={(ids) => votePoll(msg, ids)} onClose={() => closePoll(msg)} />
                                  ) : (
                                    msg.text
                                  )}
                                  {msg.attachments?.length > 0 && (
                                    <span className={`flex flex-col gap-2 ${msg.text ? "mt-2" : ""}`}>
                                      {msg.attachments.map((a) => (
                                        <AttachmentView key={a.id} attachment={a} />
                                      ))}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>

                            {msg.reactions?.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {msg.reactions.map((r) => (
                                  <button
                                    key={r.emoji}
                                    type="button"
                                    onClick={() => handleReact(msg, r.emoji)}
                                    aria-label={`${r.emoji} reaction, ${r.userIds.length}. Click to toggle`}
                                    className={`text-[10px] px-1.5 py-0.5 rounded-full border ${
                                      r.userIds.includes(user?.id) ? "border-[var(--color-brand-accent-pink)] bg-pink-50" : "border-zinc-200 bg-white"
                                    }`}
                                  >
                                    {r.emoji} {r.userIds.length}
                                  </button>
                                ))}
                              </div>
                            )}

                            <span className="text-[9px] font-bold text-gray-400 mt-1 px-1 flex items-center gap-1.5">
                              {new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                              {msg.editedAt && !msg.deleted && <span>(edited)</span>}
                              {starredIds.has(msg.id) && <span aria-label="Starred">★</span>}
                              {msg.expiresAt && <span title={`Disappears ${new Date(msg.expiresAt).toLocaleString()}`}>⏳</span>}
                              {msg.sending && <span>Sending...</span>}
                              {seen && <span>Seen</span>}
                              {msg.failed && (
                                <>
                                  <span className="text-red-500">Not sent</span>
                                  <button type="button" onClick={() => retryMessage(msg)} className="underline text-red-500">
                                    Retry
                                  </button>
                                </>
                              )}
                            </span>

                            {canAct && (
                              <div className="flex gap-2 mt-0.5 px-1 text-[9px] font-bold text-gray-400 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                <button type="button" onClick={() => setReplyingTo(msg)} className="hover:text-gray-700">Reply</button>
                                <button type="button" onClick={() => toggleStar(msg)} aria-pressed={starredIds.has(msg.id)} className="hover:text-gray-700">{starredIds.has(msg.id) ? "Unstar" : "Star"}</button>
                                <button type="button" onClick={() => togglePin(msg, !pins.some((p) => p.id === msg.id))} className="hover:text-gray-700">{pins.some((p) => p.id === msg.id) ? "Unpin" : "Pin"}</button>
                                {msg.text && !msg.poll && <button type="button" onClick={() => setForwardMsg(msg)} className="hover:text-gray-700">Forward</button>}
                                {msg.text && <button type="button" onClick={() => navigator.clipboard?.writeText(msg.text).then(() => toast.success("Copied"), () => toast.error("Could not copy"))} className="hover:text-gray-700">Copy</button>}
                                <button type="button" onClick={() => { setAiTarget({ id: msg.id, text: msg.text.slice(0, 120) }); setAiOpen(true); }} className="hover:text-gray-700">AI</button>
                                {isOutgoing && (
                                  <>
                                    {msg.text && !msg.poll && <button type="button" onClick={() => startEditing(msg)} className="hover:text-gray-700">Edit</button>}
                                    <button type="button" onClick={() => handleDeleteMessage(msg)} className="hover:text-red-600">Delete</button>
                                  </>
                                )}
                                {REACTION_CHOICES.map((emoji) => (
                                  <button key={emoji} type="button" onClick={() => handleReact(msg, emoji)} aria-label={`React ${emoji}`} className="hover:scale-125 transition-transform">
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()
                )}
                {peerTyping && (
                  <div role="status" aria-live="polite" className="text-[10px] font-bold text-gray-500 px-1">
                    {activeChat.isGroup ? "Someone" : activeChat.user.name} is typing...
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>

            {(replyingTo || editingId) && (
              <div className="px-4 py-2 border-t border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex items-center justify-between text-[10px] font-semibold text-gray-500">
                <span className="truncate">
                  {editingId ? "Editing message" : `Replying to ${replyingTo.sender?.name || "message"}: ${replyingTo.text.slice(0, 80)}`}
                </span>
                <button type="button" onClick={cancelComposerMode} className="underline shrink-0 ml-3">Cancel</button>
              </div>
            )}

            {/* Chat Input footer */}
            {pendingFiles.length > 0 && (
              <div className="px-4 pt-3 flex flex-wrap gap-2 border-t border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900/40" aria-label="Attachments to send">
                {pendingFiles.map((f) => (
                  <span key={f.localId} className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                    <span className="truncate max-w-[140px]">{f.attachment?.name || f.name}</span>
                    <span className="opacity-60">{f.status === "uploading" ? `${f.progress}%` : formatBytes(f.size)}</span>
                    <button type="button" onClick={() => removePendingFile(f)} aria-label={`Remove ${f.name}`} className="opacity-60 hover:opacity-100">
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <form onSubmit={handleSendMessage} className="p-4 border-t border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 flex items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,audio/mpeg,audio/ogg,audio/wav,audio/mp4,audio/webm,application/pdf"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              {recording ? (
                <>
                  <span role="status" className="flex-1 flex items-center gap-2 text-xs font-bold text-red-500">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" aria-hidden />
                    Recording {String(Math.floor(recordSeconds / 60)).padStart(2, "0")}:{String(recordSeconds % 60).padStart(2, "0")}
                  </span>
                  <button type="button" onClick={() => stopRecording(true)} className="text-[11px] font-bold text-gray-500 underline">
                    Cancel
                  </button>
                  <button type="button" onClick={() => stopRecording(false)} aria-label="Stop and attach recording" className="p-3 rounded-2xl bg-red-500 text-white cursor-pointer">
                    <Square size={14} />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach files"
                    title="Attach files"
                    className="p-3 bg-zinc-50 dark:bg-zinc-850 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-zinc-500 hover:text-[var(--color-brand-accent-pink)] transition-all flex items-center justify-center cursor-pointer"
                  >
                    <Paperclip size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={startRecording}
                    aria-label="Record a voice message"
                    title="Record a voice message"
                    className="p-3 bg-zinc-50 dark:bg-zinc-850 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-zinc-500 hover:text-[var(--color-brand-accent-pink)] transition-all flex items-center justify-center cursor-pointer"
                  >
                    <Mic size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => (activeChat?.id ? setPollOpen(true) : toast.error("Open a conversation first"))}
                    aria-label="Create a poll"
                    title="Create a poll"
                    className="px-3 py-2.5 bg-zinc-50 dark:bg-zinc-850 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-sm transition-all flex items-center justify-center cursor-pointer"
                  >
                    <span aria-hidden>📊</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!activeChat || !activeChat.id) {
                        toast.error("Open a conversation to schedule a message!");
                        return;
                      }
                      setScheduledMsgText(inputText);
                      setIsScheduleMsgOpen(true);
                    }}
                    className="p-3 bg-zinc-50 dark:bg-zinc-850 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-zinc-500 hover:text-[var(--color-brand-accent-pink)] hover:scale-105 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
                    title="Schedule Message"
                    aria-label="Schedule message"
                  >
                    <Clock size={14} />
                  </button>
                  <input
                    type="text"
                    value={inputText}
                    onChange={handleInputChange}
                    maxLength={4000}
                    aria-label="Message"
                    placeholder="Type a message..."
                    className="flex-1 px-4 py-2.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200 dark:border-zinc-800/60 text-xs text-zinc-800 dark:text-zinc-100 placeholder-gray-400 focus:outline-none focus:border-[var(--color-brand-accent-pink)] focus:ring-1 focus:ring-[var(--color-brand-accent-pink)]/20 transition-all duration-200"
                  />
                  <button
                    type="submit"
                    aria-label="Send message"
                    disabled={(!inputText.trim() && readyAttachments.length === 0) || uploading}
                    className="py-2.5 px-4 bg-gradient-to-r from-[var(--color-brand-accent-pink-light)] to-[var(--color-brand-accent-pink)] hover:opacity-95 text-white font-bold rounded-2xl hover:scale-105 active:scale-95 transition-all shadow-md shadow-pink-500/10 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Send size={14} strokeWidth={2.5} />
                  </button>
                </>
              )}
            </form>
          </div>

          {/* Scheduled Drawer Panel */}
          {isScheduledDrawerOpen && (
            <div className="absolute right-0 top-0 bottom-0 w-72 bg-white dark:bg-zinc-900 border-l border-zinc-150 dark:border-zinc-800 shadow-2xl flex flex-col z-20">
              <div className="px-4 py-3 border-b border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-between shrink-0 select-none">
                <span className="text-xs font-bold text-zinc-700 dark:text-zinc-300 tracking-tight uppercase">
                  Scheduled Log
                </span>
                <button
                  onClick={() => setIsScheduledDrawerOpen(false)}
                  className="p-1.5 text-zinc-400 hover:text-zinc-650 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-xl cursor-pointer"
                >
                  <X size={14} strokeWidth={2} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* Scheduled Messages List */}
                <div>
                  <h5 className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-2 border-b border-zinc-100 dark:border-zinc-800 pb-1 flex items-center gap-1.5">
                    <Clock size={11} /> Scheduled Messages
                  </h5>
                  {scheduledMessages.length === 0 ? (
                    <p className="text-[10px] text-gray-400 font-semibold italic text-center py-4">No scheduled messages</p>
                  ) : (
                    <div className="space-y-2">
                      {scheduledMessages.map((msg) => (
                        <div key={msg.id} className="p-2.5 rounded-xl border border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/30 flex flex-col gap-1">
                          <p className="text-[11px] text-zinc-700 dark:text-zinc-300 font-semibold break-all leading-tight">
                            "{msg.text}"
                          </p>
                          <div className="flex justify-between items-center mt-1">
                            <span className="text-[9px] font-bold text-gray-400">
                              {new Date(msg.scheduledAt).toLocaleString()}
                            </span>
                            <button
                              onClick={async () => {
                                  try {
                                    await api.delete(`/chat/scheduled-messages/${msg.id}`);
                                    toast.success("Scheduled message deleted");
                                    fetchScheduledItems(activeChat.id);
                                  } catch (err) {
                                    toast.error("Failed to delete");
                                  }
                              }}
                              className="text-[9px] font-bold text-[var(--color-brand-accent-pink)] hover:text-rose-600 uppercase cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Scheduled Calls List */}
                <div>
                  <h5 className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-2 border-b border-zinc-100 dark:border-zinc-800 pb-1 flex items-center gap-1.5">
                    <Phone size={11} /> Scheduled Calls
                  </h5>
                  {scheduledCalls.length === 0 ? (
                    <p className="text-[10px] text-gray-400 font-semibold italic text-center py-4">No scheduled calls</p>
                  ) : (
                    <div className="space-y-2">
                      {scheduledCalls.map((call) => (
                        <div key={call.id} className="p-2.5 rounded-xl border border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/30 flex flex-col gap-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-zinc-700 dark:text-zinc-355 truncate max-w-[120px]">
                              {call.title}
                            </span>
                            <span className="text-[8px] font-bold text-zinc-450 uppercase bg-white dark:bg-zinc-900 border border-zinc-150 dark:border-zinc-800 px-1 rounded-md">
                              {call.callType}
                            </span>
                          </div>
                          <div className="flex justify-between items-center mt-1">
                            <span className="text-[9px] font-bold text-gray-400">
                              {new Date(call.scheduledAt).toLocaleString()}
                            </span>
                            <button
                              onClick={async () => {
                                  try {
                                    await api.delete(`/chat/scheduled-calls/${call.id}`);
                                    toast.success("Scheduled call cancelled");
                                    fetchScheduledItems(activeChat.id);
                                  } catch (err) {
                                    toast.error("Failed to cancel");
                                  }
                              }}
                              className="text-[9px] font-bold text-[var(--color-brand-accent-pink)] hover:text-rose-600 uppercase cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        ) : (
          /* Welcome Card in the middle */
          <div className="w-[360px] mx-auto bg-white dark:bg-zinc-900 border border-zinc-150 dark:border-zinc-800/60 shadow-[0_8px_30px_rgba(0,0,0,0.02)] rounded-[28px] overflow-hidden flex flex-col">
            <div className="p-8 flex flex-col items-center gap-5 text-center bg-white dark:bg-zinc-900">
              <div className="w-14 h-14 rounded-full bg-[var(--color-brand-accent-pink-light)]/20 flex items-center justify-center text-[var(--color-brand-accent-pink)]">
                <MessageSquare size={24} />
              </div>
              <div className="space-y-2">
                <h4 className="text-sm font-bold text-zinc-800 dark:text-zinc-200 tracking-tight">No Chat Open</h4>
                <p className="text-xs text-gray-400 dark:text-zinc-500 font-medium max-w-[260px] leading-relaxed">
                  Choose a conversation from the left pane or click '+' to search and start custom chats!
                </p>
              </div>
              <button
                onClick={() => setIsSearchOpen(true)}
                className="mt-2 px-6 py-2.5 bg-gradient-to-r from-[var(--color-brand-accent-pink-light)] to-[var(--color-brand-accent-pink)] hover:opacity-95 text-white font-semibold text-xs rounded-2xl shadow-md shadow-pink-500/10 cursor-pointer"
              >
                Start Chatting
              </button>
            </div>
          </div>
        )}
      </div>

      {/* User Search Modal */}
      <Modal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        title="Start New Conversation"
        size="md"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
            <input
              type="text"
              placeholder="Search by name or username..."
              value={userSearchQuery}
              onChange={(e) => setUserSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-brand-bg border-2 border-[var(--color-brand-border)] text-xs text-zinc-800 dark:text-zinc-150 focus:outline-none"
            />
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {searching ? (
              <div className="text-center py-4 text-xs text-gray-500">Searching...</div>
            ) : searchResults.length === 0 ? (
              <div className="text-center py-4 text-xs text-gray-500">
                {userSearchQuery ? "No users found" : "Type to search users"}
              </div>
            ) : (
              searchResults.map((searchUser) => (
                <div
                  key={searchUser.id}
                  onClick={() => handleStartChatWithUser(searchUser)}
                  className="flex items-center gap-3 p-2.5 rounded-xl border border-zinc-200/60 hover:bg-brand-primary-light/55 cursor-pointer transition-colors"
                >
                  <Avatar src={searchUser.profileImage} username={searchUser.name} size="md" className="border border-[var(--color-brand-border)] rounded-full" />
                  <div>
                    <div className="text-xs font-black text-[var(--color-brand-border)]">{searchUser.name}</div>
                    <div className="text-[10px] text-gray-500 font-bold">@{searchUser.username}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Schedule Message Modal */}
      <Modal
        isOpen={isScheduleMsgOpen}
        onClose={() => setIsScheduleMsgOpen(false)}
        title="Schedule Message"
        size="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!scheduledMsgText.trim() || !scheduledMsgTime) {
              toast.error("Message text and time are required");
              return;
            }
            try {
              const res = await api.post("/chat/scheduled-messages", {
                conversationId: activeChat.id,
                text: scheduledMsgText.trim(),
                scheduledAt: new Date(scheduledMsgTime).toISOString(),
              });
              if (res.data.success) {
                toast.success("Message scheduled successfully!");
                setIsScheduleMsgOpen(false);
                setScheduledMsgText("");
                setScheduledMsgTime("");
                fetchScheduledItems(activeChat.id);
              }
            } catch (err) {
              console.error("Error scheduling message:", err);
              toast.error("Failed to schedule message");
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase">Message Text</label>
            <textarea
              value={scheduledMsgText}
              onChange={(e) => setScheduledMsgText(e.target.value)}
              placeholder="Type your message to schedule..."
              className="w-full mt-1.5 px-3 py-2 rounded-xl bg-brand-bg border-2 border-[var(--color-brand-border)] text-xs text-zinc-800 dark:text-zinc-150 placeholder-gray-400 focus:outline-none resize-none"
              rows={3}
              required
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase">Send Time</label>
            <input
              type="datetime-local"
              value={scheduledMsgTime}
              onChange={(e) => setScheduledMsgTime(e.target.value)}
              className="w-full mt-1.5 px-3 py-2 rounded-xl bg-brand-bg border-2 border-[var(--color-brand-border)] text-xs text-zinc-800 dark:text-zinc-150 focus:outline-none cursor-pointer"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setIsScheduleMsgOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Schedule Message
            </Button>
          </div>
        </form>
      </Modal>

      {/* Call Options Modal (Start Instant or Schedule Call) */}
      <Modal
        isOpen={isCallModalOpen}
        onClose={() => setIsCallModalOpen(false)}
        title="Call Options"
        size="md"
      >
        <div className="space-y-6">
          {/* Live call row */}
          <div className="p-4 rounded-2xl bg-brand-primary-light/40 border-2 border-dashed border-[var(--color-brand-border)] flex flex-col items-center gap-3 text-center">
            <h4 className="font-retro text-xs font-black text-[var(--color-brand-border)]">CALL NOW</h4>
            {activeChat?.isGroup ? (
              <p className="text-[10px] text-gray-500 font-semibold max-w-[300px]">Live calls work in one-to-one chats. You can still schedule a call reminder for the group below.</p>
            ) : !activeChat?.id ? (
              <p className="text-[10px] text-gray-500 font-semibold max-w-[300px]">Send a first message to start this conversation, then you can call.</p>
            ) : !callsAvailable ? (
              <p className="text-[10px] text-gray-500 font-semibold max-w-[300px]">Your browser does not support calling (WebRTC).</p>
            ) : (
              <p className="text-[10px] text-gray-500 font-semibold max-w-[300px]">
                Rings {activeChat?.user?.name} if they are online. Your browser will ask for microphone{" "}
                {"and camera access."}
              </p>
            )}
            <div className="flex gap-2.5">
              <Button
                variant="primary"
                disabled={!activeChat?.id || activeChat?.isGroup || !callsAvailable}
                onClick={() => {
                  setIsCallModalOpen(false);
                  startCall(activeChat, "audio");
                }}
                iconBefore={<Phone size={14} />}
              >
                Audio call
              </Button>
              <Button
                variant="accent"
                disabled={!activeChat?.id || activeChat?.isGroup || !callsAvailable}
                onClick={() => {
                  setIsCallModalOpen(false);
                  startCall(activeChat, "video");
                }}
                iconBefore={<Video size={14} />}
              >
                Video call
              </Button>
            </div>
          </div>

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-zinc-200"></div>
            <span className="flex-shrink mx-4 text-xs font-bold text-gray-400">OR SCHEDULE CALL</span>
            <div className="flex-grow border-t border-zinc-200"></div>
          </div>

          {/* Schedule Call Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!scheduledCallTitle.trim() || !scheduledCallTime) {
                toast.error("Call title and time are required");
                return;
              }
              try {
                const res = await api.post("/chat/scheduled-calls", {
                  conversationId: activeChat.id,
                  title: scheduledCallTitle.trim(),
                  callType: scheduledCallType,
                  scheduledAt: new Date(scheduledCallTime).toISOString(),
                });
                if (res.data.success) {
                  toast.success("Call scheduled successfully!");
                  setIsCallModalOpen(false);
                  setScheduledCallTitle("");
                  setScheduledCallTime("");
                  fetchScheduledItems(activeChat.id);
                  // Refresh messages feed to see the "scheduled call" notice
                  if (activeChat.id) {
                    const msgRes = await api.get(`/chat/messages/${activeChat.id}`);
                    if (msgRes.data.success) {
                      setMessages(msgRes.data.messages);
                    }
                  }
                }
              } catch (err) {
                console.error("Error scheduling call:", err);
                toast.error("Failed to schedule call");
              }
            }}
            className="space-y-4"
          >
            <div>
              <label className="text-xs font-semibold text-gray-500 uppercase">Call Topic/Title</label>
              <input
                type="text"
                value={scheduledCallTitle}
                onChange={(e) => setScheduledCallTitle(e.target.value)}
                placeholder="Weekly Sync, Brainstorming, etc."
                className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-brand-bg border-2 border-[var(--color-brand-border)] text-xs text-zinc-800 dark:text-zinc-150 focus:outline-none"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase">Call Type</label>
                <select
                  value={scheduledCallType}
                  onChange={(e) => setScheduledCallType(e.target.value)}
                  className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-brand-bg border-2 border-[var(--color-brand-border)] text-xs text-zinc-800 dark:text-zinc-150 focus:outline-none cursor-pointer"
                >
                  <option value="audio">Audio Connection</option>
                  <option value="video">Video Stream</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase">Scheduled Time</label>
                <input
                  type="datetime-local"
                  value={scheduledCallTime}
                  onChange={(e) => setScheduledCallTime(e.target.value)}
                  className="w-full mt-1.5 px-3 py-2.5 rounded-xl bg-brand-bg border-2 border-[var(--color-brand-border)] text-xs text-zinc-800 dark:text-zinc-150 focus:outline-none cursor-pointer"
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setIsCallModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Schedule Call
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      {activeChat?.id && <SharedMediaModal isOpen={mediaOpen} onClose={() => setMediaOpen(false)} conversationId={activeChat.id} />}
      {activeChat?.id && <DisappearingModal isOpen={disappearOpen} onClose={() => setDisappearOpen(false)} conversationId={activeChat.id} current={activeChat.disappearAfterSeconds} />}
      {activeChat?.id && <PollModal isOpen={pollOpen} onClose={() => setPollOpen(false)} conversationId={activeChat.id} />}
      <ForwardModal isOpen={Boolean(forwardMsg)} onClose={() => setForwardMsg(null)} message={forwardMsg} conversations={conversations} />
      <PinnedModal isOpen={pinsOpen} onClose={() => setPinsOpen(false)} pins={pins} onUnpin={(m) => togglePin(m, false)} />
      <StarredModal
        isOpen={starredOpen}
        onClose={() => setStarredOpen(false)}
        onOpenConversation={(id) => {
          const found = conversations.find((c) => c.id === id);
          if (found) setActiveChat(found);
        }}
      />
      <MessageSearchModal
        isOpen={msgSearchOpen}
        onClose={() => setMsgSearchOpen(false)}
        activeChat={activeChat}
        onOpenConversation={(id) => {
          const found = conversations.find((c) => c.id === id);
          if (found) setActiveChat(found);
        }}
      />
      <NewGroupModal
        isOpen={newGroupOpen}
        onClose={() => setNewGroupOpen(false)}
        onCreated={async (conversationId) => {
          const list = await fetchConversations();
          const created = list.find((c) => c.id === conversationId);
          if (created) setActiveChat(created);
        }}
      />
      {activeChat?.isGroup && (
        <GroupInfoModal
          isOpen={groupInfoOpen}
          onClose={() => setGroupInfoOpen(false)}
          conversationId={activeChat.id}
          currentUserId={user?.id}
          onChanged={fetchConversations}
          onLeft={() => {
            setActiveChat(null);
            fetchConversations();
          }}
        />
      )}
      <AiAssistModal
        isOpen={aiOpen}
        onClose={() => setAiOpen(false)}
        conversationId={activeChat?.id || null}
        draftText={inputText}
        targetMessage={aiTarget}
        onUseText={(text) => {
          setEditingId(null);
          setInputText(text.slice(0, 4000));
        }}
      />

      {/* Incoming Call Ringing Dialog */}
      {incomingCall && (
        <div className="fixed bottom-6 right-6 w-80 bg-white dark:bg-zinc-900 p-5 shadow-[0_10px_35px_rgba(0,0,0,0.06)] z-50 flex flex-col gap-4 border border-zinc-150 dark:border-zinc-800 rounded-3xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[var(--color-brand-accent-pink-light)]/20 text-[var(--color-brand-accent-pink)] flex items-center justify-center animate-pulse">
              <Phone size={16} />
            </div>
            <div>
              <h4 className="text-xs font-bold text-zinc-850 dark:text-zinc-200 tracking-wider">Scheduled call reminder</h4>
              <p className="text-[10px] text-gray-400 dark:text-zinc-500 font-semibold">
                "{incomingCall.title}" with {incomingCall.hostName} ({incomingCall.callType}) is due now. Live calling is not available yet.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1 text-xs py-2"
              onClick={() => setIncomingCall(null)}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Chat;
