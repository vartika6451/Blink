import axios from "axios";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

// The short-lived access token lives only in memory (not localStorage), so injected scripts cannot
// read a long-lived credential. The refresh token is an httpOnly cookie that scripts cannot read at all.
let accessToken = null;
const sessionExpiredListeners = new Set();

export const getAccessToken = () => accessToken;
export const setAccessToken = (token) => {
  accessToken = token || null;
};
export const onSessionExpired = (fn) => {
  sessionExpiredListeners.add(fn);
  return () => sessionExpiredListeners.delete(fn);
};
export const notifySessionExpired = () => {
  accessToken = null;
  sessionExpiredListeners.forEach((fn) => fn());
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const csrfHeaders = { "X-Requested-With": "blink" };

let refreshPromise = null;

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
export const refreshAccessToken = () => {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          // Plain axios on purpose: the instance below has an interceptor that would call back into this function.
          const res = await axios.post(`${API_BASE_URL}/auth/refresh`, null, { withCredentials: true, headers: csrfHeaders });
          setAccessToken(res.data.token);
          return res.data;
        } catch (err) {
          // Another tab rotated the cookie a moment ago. Wait for its response to land and try again.
          if (err.response?.status === 409 && attempt < 2) {
            await sleep(700);
            continue;
          }
          throw err;
        }
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

const tokenExpiresInMs = (token) => {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.exp * 1000 - Date.now();
  } catch {
    return 0;
  }
};

/** Returns an access token with at least a minute of life left, refreshing if needed. Null when signed out. */
export const getValidAccessToken = async () => {
  if (accessToken && tokenExpiresInMs(accessToken) > 60_000) return accessToken;
  try {
    return (await refreshAccessToken()).token;
  } catch {
    return null;
  }
};

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { "Content-Type": "application/json", ...csrfHeaders },
});

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

const AUTH_PATHS = ["/auth/login", "/auth/register", "/auth/google", "/auth/refresh", "/auth/logout"];

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    const isAuthCall = AUTH_PATHS.some((p) => config?.url?.endsWith(p));
    if (response?.status !== 401 || !config || config._retried || isAuthCall) throw error;

    config._retried = true;
    try {
      const { token } = await refreshAccessToken();
      config.headers.Authorization = `Bearer ${token}`;
      return api(config);
    } catch (refreshError) {
      if (refreshError.response?.status === 401) notifySessionExpired();
      throw error;
    }
  }
);

export default api;
