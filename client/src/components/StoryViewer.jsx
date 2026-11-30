"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { toast } from "react-hot-toast";
import Avatar from "./Avatar";
import api from "../utils/api";
import { getAttachmentUrl } from "../utils/attachmentUrls";

const IMAGE_MS = 5000;

/** Full-screen viewer for one person's stories. */
const StoryViewer = ({ group, meId, onClose, onChanged }) => {
  const [index, setIndex] = useState(() => {
    const firstUnseen = group.stories.findIndex((s) => !s.viewed);
    return firstUnseen === -1 ? 0 : firstUnseen;
  });
  const [url, setUrl] = useState(null);
  const [viewers, setViewers] = useState(null);
  const timer = useRef(null);
  const story = group.stories[index];
  const own = story.authorId === meId;

  const next = useCallback(() => {
    if (index + 1 < group.stories.length) setIndex(index + 1);
    else onClose();
  }, [index, group.stories.length, onClose]);
  const prev = () => setIndex((i) => Math.max(0, i - 1));

  // Load media and count the view.
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setViewers(null);
    getAttachmentUrl(story.media.id).then((u) => !cancelled && setUrl(u)).catch(() => !cancelled && toast.error("This story is no longer available"));
    if (!own && !story.viewed) api.post(`/stories/${story.id}/view`).then(onChanged).catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.id]);

  // Photos advance on their own; videos advance when they end.
  useEffect(() => {
    clearTimeout(timer.current);
    if (url && story.media.kind === "IMAGE") timer.current = setTimeout(next, IMAGE_MS);
    return () => clearTimeout(timer.current);
  }, [url, story.media.kind, next]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const remove = async () => {
    if (!window.confirm("Delete this story?")) return;
    try {
      await api.delete(`/stories/${story.id}`);
      toast.success("Story deleted");
      onChanged();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not delete the story");
    }
  };

  const showViewers = async () => {
    try {
      setViewers((await api.get(`/stories/${story.id}/viewers`)).data.viewers);
    } catch {
      toast.error("Could not load viewers");
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={`${group.author.name}'s story`} className="fixed inset-0 z-[70] bg-black text-white flex flex-col">
      <div className="flex gap-1 p-3">
        {group.stories.map((s, i) => (
          <span key={s.id} className={`h-1 flex-1 rounded ${i < index ? "bg-white" : i === index ? "bg-white/80" : "bg-white/30"}`} aria-hidden />
        ))}
      </div>
      <div className="flex items-center justify-between px-4 pb-2">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar src={group.author.profileImage} username={group.author.name} size="sm" className="rounded-full" />
          <span className="text-sm font-bold truncate">{group.author.name}</span>
          <span className="text-[11px] opacity-60">{new Date(story.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
        </div>
        <button onClick={onClose} aria-label="Close story" className="p-2 rounded-full hover:bg-white/10">
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 relative flex items-center justify-center min-h-0">
        {!url ? (
          <span className="text-xs opacity-60">Loading...</span>
        ) : story.media.kind === "VIDEO" ? (
          <video key={url} src={url} autoPlay playsInline controls onEnded={next} className="max-h-full max-w-full" aria-label={story.caption || "Story video"} />
        ) : (
          <img src={url} alt={story.caption || "Story"} className="max-h-full max-w-full object-contain" />
        )}
        <button onClick={prev} aria-label="Previous story" className="absolute left-0 top-0 bottom-16 w-1/4" />
        <button onClick={next} aria-label="Next story" className="absolute right-0 top-0 bottom-16 w-1/4" />
      </div>

      <div className="p-4 flex flex-col gap-2 items-center text-center">
        {story.caption && <p className="text-sm">{story.caption}</p>}
        {own && (
          <div className="flex items-center gap-4 text-[11px]">
            <button onClick={showViewers} className="underline">{viewers ? `${viewers.length} ${viewers.length === 1 ? "view" : "views"}` : "Who viewed"}</button>
            <button onClick={remove} className="underline text-red-400">Delete</button>
          </div>
        )}
        {viewers && viewers.length > 0 && <p className="text-[11px] opacity-70 max-w-md">{viewers.map((v) => v.name).join(", ")}</p>}
      </div>
    </div>
  );
};

export default StoryViewer;
