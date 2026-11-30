"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import api, { refreshAccessToken, setAccessToken, onSessionExpired } from "../utils/api.js";
import { clearAllDrafts } from "../utils/drafts.js";

const AuthContext = createContext(null);

const extractErrorMessage = (error, defaultMsg) => {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response?.data?.error) return error.response.data.error;
  if (error.request) return "Server is unreachable. Please make sure the backend server is running.";
  return error.message || defaultMsg;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const clearLocalSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    localStorage.removeItem("blink_active_chat");
    clearAllDrafts(); // unsent text must not outlive the session on a shared computer
    // Tokens and the user object used to be kept here by older versions.
    localStorage.removeItem("blink_token");
    localStorage.removeItem("blink_user");
  }, []);

  // Restore the session from the httpOnly refresh cookie.
  useEffect(() => {
    let cancelled = false;
    refreshAccessToken()
      .then((data) => {
        if (!cancelled) setUser(data.user);
      })
      .catch(() => {
        /* no valid session: the visitor is signed out */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The server ended this session (logout elsewhere, revoked device, expired refresh token).
  useEffect(() => onSessionExpired(clearLocalSession), [clearLocalSession]);

  const authenticate = async (path, body, fallback) => {
    setLoading(true);
    try {
      const res = await api.post(path, body);
      if (res.data.success) {
        setAccessToken(res.data.token);
        setUser(res.data.user);
        return res.data.user;
      }
      return undefined;
    } catch (error) {
      throw new Error(extractErrorMessage(error, fallback));
    } finally {
      setLoading(false);
    }
  };

  const login = (email, password) => authenticate("/auth/login", { email, password }, "Failed to log in");
  const signup = (name, username, email, password) =>
    authenticate("/auth/register", { name, username, email, password }, "Failed to sign up");
  const loginWithGoogle = (idToken) => authenticate("/auth/google", { idToken }, "Failed to authenticate with Google");

  const logout = async () => {
    try {
      await api.post("/auth/logout"); // revokes this device's session on the server
    } catch {
      /* local sign-out still happens */
    }
    clearLocalSession();
  };

  const updateUserProfile = async (updatedData) => {
    try {
      const res = await api.put("/users/profile", updatedData);
      if (res.data.success) {
        setUser((prev) => ({ ...prev, ...res.data.user }));
        return res.data.user;
      }
      return undefined;
    } catch (error) {
      throw new Error(extractErrorMessage(error, "Failed to update profile"));
    }
  };

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: !!user, loading, login, signup, loginWithGoogle, logout, updateUserProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};
