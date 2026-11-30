"use client";

import React from "react";

/** One poll inside a message bubble. Votes are not anonymous: counts and voter ids come from the server. */
const PollView = ({ poll, meId, isOwner, onVote, onClose }) => {
  const total = new Set(poll.options.flatMap((o) => o.userIds)).size;
  const mine = poll.options.filter((o) => o.userIds.includes(meId)).map((o) => o.id);

  const choose = (optionId) => {
    if (poll.closed) return;
    if (poll.multiple) onVote(mine.includes(optionId) ? mine.filter((id) => id !== optionId) : [...mine, optionId]);
    else onVote(mine.includes(optionId) ? [] : [optionId]);
  };

  return (
    <div className="min-w-[220px] max-w-[300px]" role="group" aria-label={`Poll: ${poll.question}`}>
      <p className="text-xs font-black mb-2">📊 {poll.question}</p>
      <ul className="flex flex-col gap-1.5">
        {poll.options.map((o) => {
          const count = o.userIds.length;
          const pct = total ? Math.round((count / total) * 100) : 0;
          const selected = mine.includes(o.id);
          return (
            <li key={o.id}>
              <button
                type="button"
                disabled={poll.closed}
                onClick={() => choose(o.id)}
                aria-pressed={selected}
                className={`relative w-full text-left px-3 py-2 rounded-lg overflow-hidden border text-[11px] font-semibold ${selected ? "border-[var(--color-brand-border)]" : "border-black/10"} disabled:cursor-default`}
              >
                <span className="absolute inset-y-0 left-0 bg-black/10" style={{ width: `${pct}%` }} aria-hidden />
                <span className="relative flex justify-between gap-3">
                  <span>{selected ? "✓ " : ""}{o.text}</span>
                  <span className="shrink-0 opacity-70">{count} · {pct}%</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-[9px] mt-2 opacity-60 flex items-center justify-between gap-2">
        <span>
          {total} {total === 1 ? "vote" : "votes"}
          {poll.multiple ? " · choose several" : ""}
          {poll.closed ? " · closed" : ""}
        </span>
        {isOwner && !poll.closed && (
          <button type="button" onClick={onClose} className="underline font-bold">
            Close poll
          </button>
        )}
      </p>
    </div>
  );
};

export default PollView;
