// utils/bots.js
// Built-in assistant accounts. They must never be loggable by password or token exchange.
export const BOT_USERNAMES = Object.freeze(["jarvis", "copilot", "echo_bot"]);
export const BOT_EMAIL_DOMAIN = "@blink.ai";

export const isBotUser = (user) =>
  Boolean(user) &&
  (BOT_USERNAMES.includes(user.username) || String(user.email || "").toLowerCase().endsWith(BOT_EMAIL_DOMAIN));
