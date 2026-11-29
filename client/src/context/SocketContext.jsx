"use client";

import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from "react";
import { getValidAccessToken, notifySessionExpired } from "../utils/api";

const SocketContext = createContext(null);

/**
 * One WebSocket for the whole dashboard, with automatic reconnect (exponential backoff).
 * Consumers subscribe to events instead of owning a connection:
 *   subscribe(fn)      fn(event) for every server event; returns an unsubscribe function
 *   subscribeOpen(fn)  fn(isReconnect) each time the socket (re)opens
 *   send(obj)          returns false when the socket is not open
 */
export const SocketProvider = ({ children }) => {
  const socketRef = useRef(null);
  const listeners = useRef(new Set());
  const openListeners = useRef(new Set());
  const [connectionState, setConnectionState] = useState("connecting");

  useEffect(() => {
    let closedByUs = false;
    let attempt = 0;
    let reconnectTimer = null;
    let hasConnectedBefore = false;

    const connect = async () => {
      // A token with a minute of life left is refreshed first, so reconnects never use an expired one.
      const token = await getValidAccessToken();
      if (!token || closedByUs) return;
      const wsBase =
        process.env.NEXT_PUBLIC_WS_URL ||
        `${window.location.protocol === "https:" ? "wss:" : "ws:"}//localhost:5001`;
      const socket = new WebSocket(`${wsBase}?token=${encodeURIComponent(token)}`);
      socketRef.current = socket;
      setConnectionState("connecting");

      socket.onopen = () => {
        attempt = 0;
        setConnectionState("online");
        const isReconnect = hasConnectedBefore;
        hasConnectedBefore = true;
        openListeners.current.forEach((fn) => fn(isReconnect));
      };

      socket.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        listeners.current.forEach((fn) => {
          try {
            fn(data);
          } catch (err) {
            console.error("Socket listener failed:", err);
          }
        });
      };

      socket.onclose = (event) => {
        if (socketRef.current === socket) socketRef.current = null;
        if (closedByUs) return;
        if (event.code === 4001) {
          // The server ended this session (for example "log out everywhere").
          notifySessionExpired();
          return;
        }
        setConnectionState("offline");
        const delay = Math.min(30000, 1000 * 2 ** attempt) + Math.random() * 500;
        attempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      closedByUs = true;
      clearTimeout(reconnectTimer);
      const socket = socketRef.current;
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
    };
  }, []);

  const send = useCallback((message) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }, []);

  const isOpen = useCallback(() => socketRef.current?.readyState === WebSocket.OPEN, []);

  const subscribe = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);

  const subscribeOpen = useCallback((fn) => {
    openListeners.current.add(fn);
    // If the socket is already open, tell the new subscriber right away.
    if (socketRef.current?.readyState === WebSocket.OPEN) fn(false);
    return () => openListeners.current.delete(fn);
  }, []);

  const value = useMemo(
    () => ({ send, isOpen, subscribe, subscribeOpen, connectionState }),
    [send, isOpen, subscribe, subscribeOpen, connectionState]
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
};

export const useSocket = () => {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error("useSocket must be used within a SocketProvider");
  return ctx;
};
