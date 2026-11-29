// utils/searchQuery.js
// Turns a natural-language search such as "messages from Sam last week about the meeting"
// into structured filters. Pure and deterministic: it runs locally, so no message text or
// query ever leaves the server for this feature.
import { ValidationError } from "./validate.js";

const DAY = 24 * 60 * 60 * 1000;

// Filler words removed before keywords are matched.
const STOPWORDS = new Set([
  "find", "search", "show", "me", "my", "all", "any", "message", "messages", "msg", "msgs", "chat", "chats", "conversation",
  "where", "when", "that", "which", "who", "someone", "somebody", "anyone", "shared", "sent", "send", "said", "wrote", "mentioned",
  "the", "a", "an", "of", "to", "in", "on", "at", "for", "with", "about", "containing", "contains", "contain", "have", "has", "had",
  "i", "we", "you", "was", "were", "is", "are", "and", "or", "from", "by", "last", "this", "past", "ago", "during", "between",
]);

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Start of the local day containing `date`, for a user whose clock is `tzOffsetMinutes` behind UTC (Date#getTimezoneOffset). */
const startOfLocalDay = (date, tzOffsetMinutes) => {
  const shifted = date.getTime() - tzOffsetMinutes * 60000;
  const dayStart = Math.floor(shifted / DAY) * DAY;
  return new Date(dayStart + tzOffsetMinutes * 60000);
};

const mondayOf = (dayStart, tzOffsetMinutes) => {
  const localDay = new Date(dayStart.getTime() - tzOffsetMinutes * 60000).getUTCDay(); // 0 = Sunday
  const sinceMonday = (localDay + 6) % 7;
  return new Date(dayStart.getTime() - sinceMonday * DAY);
};

const localMonthStart = (dayStart, tzOffsetMinutes, monthShift = 0) => {
  const local = new Date(dayStart.getTime() - tzOffsetMinutes * 60000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + monthShift, 1) + tzOffsetMinutes * 60000);
};

/**
 * @param {string} raw user text
 * @param {Date} now injectable clock
 * @param {number} tzOffsetMinutes browser's Date#getTimezoneOffset() (UTC minus local, in minutes)
 * @returns {{keywords: string[], fromMe: boolean, fromName: string|null, dateFrom: Date|null, dateTo: Date|null, description: string[]}}
 */
export const parseSearchQuery = (raw, now = new Date(), tzOffsetMinutes = 0) => {
  if (typeof raw !== "string") throw new ValidationError("Search text is required");
  let text = raw.replace(/\s+/g, " ").trim();
  if (text.length < 2) throw new ValidationError("Enter at least 2 characters to search");
  if (text.length > 200) throw new ValidationError("Search text is too long");

  const offset = Number.isFinite(tzOffsetMinutes) ? Math.max(-840, Math.min(840, Math.trunc(tzOffsetMinutes))) : 0;
  const today = startOfLocalDay(now, offset);
  const lower = () => text.toLowerCase();

  let dateFrom = null;
  let dateTo = null;
  const description = [];
  const consume = (re) => {
    const m = lower().match(re);
    if (!m) return null;
    text = (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
    return m;
  };
  const setRange = (from, to, label) => {
    dateFrom = from;
    dateTo = to;
    description.push(label);
  };

  let m;
  if ((m = consume(/\b(?:in the |over the )?(?:last|past) (\d{1,3}) days?\b/))) {
    const n = Math.min(365, Number(m[1]));
    setRange(new Date(today.getTime() - (n - 1) * DAY), new Date(today.getTime() + DAY), `last ${n} days`);
  } else if (consume(/\byesterday\b/)) {
    setRange(new Date(today.getTime() - DAY), today, "yesterday");
  } else if (consume(/\btoday\b/)) {
    setRange(today, new Date(today.getTime() + DAY), "today");
  } else if (consume(/\blast week\b/)) {
    const thisMonday = mondayOf(today, offset);
    setRange(new Date(thisMonday.getTime() - 7 * DAY), thisMonday, "last week");
  } else if (consume(/\bthis week\b/)) {
    const thisMonday = mondayOf(today, offset);
    setRange(thisMonday, new Date(thisMonday.getTime() + 7 * DAY), "this week");
  } else if (consume(/\blast month\b/)) {
    setRange(localMonthStart(today, offset, -1), localMonthStart(today, offset, 0), "last month");
  } else if (consume(/\bthis month\b/)) {
    setRange(localMonthStart(today, offset, 0), localMonthStart(today, offset, 1), "this month");
  } else if ((m = consume(new RegExp(`\\b(?:in|during) (${MONTHS.join("|")})(?: (\\d{4}))?\\b`)))) {
    const monthIndex = MONTHS.indexOf(m[1]);
    const local = new Date(today.getTime() - offset * 60000);
    let year = m[2] ? Number(m[2]) : local.getUTCFullYear();
    if (!m[2] && monthIndex > local.getUTCMonth()) year -= 1; // "in December" in March means last December
    setRange(
      new Date(Date.UTC(year, monthIndex, 1) + offset * 60000),
      new Date(Date.UTC(year, monthIndex + 1, 1) + offset * 60000),
      `${m[1]} ${year}`
    );
  }

  let fromMe = false;
  let fromName = null;
  if (consume(/\b(?:from|by) me\b/) || consume(/\bi (?:sent|wrote|said)\b/)) {
    fromMe = true;
    description.push("sent by you");
  } else if ((m = consume(/\b(?:from|by) ([a-z0-9_.'-]{2,30})\b/))) {
    fromName = m[1];
    description.push(`from ${fromName}`);
  }

  const keywords = [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_@.:/#'-]+/gu, " ")
        .split(" ")
        .map((w) => w.replace(/^['.-]+|['.-]+$/g, ""))
        .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    ),
  ].slice(0, 6);

  if (keywords.length) description.unshift(`containing ${keywords.map((k) => `"${k}"`).join(" and ")}`);

  if (keywords.length === 0 && !fromMe && !fromName && !dateFrom) {
    throw new ValidationError("Add a word to look for, a person, or a time such as 'last week'");
  }

  return { keywords, fromMe, fromName, dateFrom, dateTo, description };
};
