"use client";

import React, { useEffect, useState } from "react";
import { getAttachmentUrl, formatBytes } from "../utils/attachmentUrls";

/** Renders one attachment. The signed link is fetched when the component appears. */
const AttachmentView = ({ attachment, compact = false }) => {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getAttachmentUrl(attachment.id)
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [attachment.id]);

  // A link may expire while the page stays open; ask for a new one and retry once.
  const refresh = () => {
    setUrl(null);
    getAttachmentUrl(attachment.id).then(setUrl).catch(() => setFailed(true));
  };

  if (failed) return <span className="block text-[10px] opacity-60 italic">Attachment unavailable</span>;
  if (!url) return <span className="block w-40 h-24 rounded-lg bg-black/10 animate-pulse" aria-label={`Loading ${attachment.name}`} />;

  if (attachment.kind === "IMAGE") {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open image ${attachment.name}`}>
        <img src={url} alt={attachment.name} loading="lazy" onError={refresh} className={`${compact ? "w-full h-28 object-cover" : "max-w-[260px] max-h-[260px]"} rounded-lg`} />
      </a>
    );
  }
  if (attachment.kind === "VIDEO") {
    return <video src={url} controls preload="metadata" onError={refresh} className={`${compact ? "w-full h-28" : "max-w-[300px] max-h-[260px]"} rounded-lg bg-black`} aria-label={attachment.name} />;
  }
  if (attachment.kind === "AUDIO") {
    return <audio src={url} controls preload="none" onError={refresh} className="max-w-[260px]" aria-label={attachment.name} />;
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-black/10 hover:bg-black/20 text-[11px] font-bold underline-offset-2">
      <span aria-hidden>📄</span>
      <span className="truncate max-w-[180px]">{attachment.name}</span>
      <span className="opacity-60 font-medium">{formatBytes(attachment.size)}</span>
    </a>
  );
};

export default AttachmentView;
