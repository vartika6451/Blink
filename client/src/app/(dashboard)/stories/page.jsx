"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "react-hot-toast";
import api from "../../../utils/api";
import { useAuth } from "../../../context/AuthContext";
import Avatar from "../../../components/Avatar";
import Modal from "../../../components/Modal";
import StoryViewer from "../../../components/StoryViewer";

const Stories = () => {
  const { user } = useAuth();
  const [feed, setFeed] = useState(null);
  const [viewing, setViewing] = useState(null); // index into feed
  const fileRef = useRef(null);

  // Composer
  const [composerOpen, setComposerOpen] = useState(false);
  const [upload, setUpload] = useState(null); // { name, progress, attachment }
  const [caption, setCaption] = useState("");
  const [audience, setAudience] = useState("FRIENDS");
  const [friends, setFriends] = useState([]);
  const [selected, setSelected] = useState([]);
  const [posting, setPosting] = useState(false);

  const load = useCallback(async () => {
    try {
      setFeed((await api.get("/stories")).data.feed);
    } catch (err) {
      setFeed([]);
      toast.error(err.response?.data?.message || "Could not load stories");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pickFile = async (file) => {
    if (!file) return;
    setComposerOpen(true);
    setCaption("");
    setAudience("FRIENDS");
    setSelected([]);
    setUpload({ name: file.name, progress: 0, attachment: null });
    api.get("/friends").then((res) => setFriends(res.data.friends || [])).catch(() => {});
    try {
      const res = await api.post("/attachments", file, {
        headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
        onUploadProgress: (e) => setUpload((u) => u && { ...u, progress: e.total ? Math.round((e.loaded / e.total) * 100) : 0 }),
      });
      const attachment = res.data.attachment;
      if (attachment.kind !== "IMAGE" && attachment.kind !== "VIDEO") {
        api.delete(`/attachments/${attachment.id}`).catch(() => {});
        throw new Error("Stories can be photos or videos.");
      }
      setUpload((u) => u && { ...u, progress: 100, attachment });
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Upload failed");
      setComposerOpen(false);
      setUpload(null);
    }
  };

  const closeComposer = () => {
    if (upload?.attachment) api.delete(`/attachments/${upload.attachment.id}`).catch(() => {});
    setComposerOpen(false);
    setUpload(null);
  };

  const post = async () => {
    setPosting(true);
    try {
      await api.post("/stories", { attachmentId: upload.attachment.id, caption: caption || undefined, audience, ...(audience === "SELECTED" ? { userIds: selected } : {}) });
      toast.success("Story posted for 24 hours");
      setComposerOpen(false);
      setUpload(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not post the story");
    } finally {
      setPosting(false);
    }
  };

  const mine = feed?.find((g) => g.author.id === user?.id);

  return (
    <div className="flex-1 p-6 overflow-y-auto max-w-3xl mx-auto w-full">
      <h1 className="text-xl font-bold text-zinc-800 dark:text-zinc-100 mb-1">Stories</h1>
      <p className="text-xs text-gray-500 mb-6">Photos and videos that disappear after 24 hours. Only your friends can see them.</p>

      <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm" onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ""; }} />

      <div className="flex gap-5 overflow-x-auto pb-3" aria-label="Stories">
        <button onClick={() => fileRef.current?.click()} className="flex flex-col items-center gap-2 shrink-0" aria-label="Add a story">
          <span className="w-16 h-16 rounded-full border-2 border-dashed border-zinc-300 dark:border-zinc-600 flex items-center justify-center text-zinc-500">
            <Plus size={20} />
          </span>
          <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">Add story</span>
        </button>

        {feed === null ? (
          <span className="text-xs text-gray-400 self-center">Loading...</span>
        ) : (
          feed.map((group, i) => (
            <button key={group.author.id} onClick={() => setViewing(i)} className="flex flex-col items-center gap-2 shrink-0 w-16" aria-label={`${group.author.id === user?.id ? "Your" : group.author.name + "'s"} stories${group.hasUnseen ? ", new" : ""}`}>
              <span className={`p-0.5 rounded-full ${group.hasUnseen ? "bg-gradient-to-tr from-[var(--color-brand-accent-pink)] to-amber-400" : "bg-zinc-300 dark:bg-zinc-600"}`}>
                <span className="block p-0.5 rounded-full bg-white dark:bg-zinc-900">
                  <Avatar src={group.author.profileImage} username={group.author.name} size="lg" className="rounded-full" />
                </span>
              </span>
              <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 truncate w-full text-center">{group.author.id === user?.id ? "Your story" : group.author.name}</span>
            </button>
          ))
        )}
      </div>

      {feed && feed.length === 0 && <p className="text-xs text-gray-400 mt-8 text-center">No stories right now. Add one, or wait for your friends to post.</p>}
      {mine && <p className="text-[11px] text-gray-400 mt-4">You have {mine.stories.length} active {mine.stories.length === 1 ? "story" : "stories"}. Open yours to see who viewed them.</p>}

      {viewing !== null && feed?.[viewing] && (
        <StoryViewer group={feed[viewing]} meId={user?.id} onClose={() => { setViewing(null); load(); }} onChanged={load} />
      )}

      <Modal isOpen={composerOpen} onClose={closeComposer} title="New story" size="md">
        <div className="flex flex-col gap-4">
          {!upload?.attachment ? (
            <p className="text-xs text-gray-500" role="status">Uploading {upload?.name}... {upload?.progress}%</p>
          ) : (
            <>
              <p className="text-xs text-gray-500 truncate">Ready: {upload.attachment.name}</p>
              <input aria-label="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={200} placeholder="Add a caption (optional)" className="px-3 py-2 rounded-xl text-xs border border-zinc-200 dark:border-zinc-700 bg-transparent" />
              <fieldset className="flex flex-col gap-2">
                <legend className="text-[11px] font-bold text-gray-500 mb-1">Who can see it</legend>
                <label className="flex items-center gap-2 text-xs"><input type="radio" checked={audience === "FRIENDS"} onChange={() => setAudience("FRIENDS")} className="accent-[var(--color-brand-accent-pink)]" /> All my friends</label>
                <label className="flex items-center gap-2 text-xs"><input type="radio" checked={audience === "SELECTED"} onChange={() => setAudience("SELECTED")} className="accent-[var(--color-brand-accent-pink)]" /> Only selected friends</label>
                {audience === "SELECTED" && (
                  <div className="max-h-40 overflow-y-auto flex flex-col gap-1 pl-6">
                    {friends.length === 0 && <span className="text-[11px] text-gray-400">You have no friends yet.</span>}
                    {friends.map((f) => (
                      <label key={f.id} className="flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={selected.includes(f.id)} onChange={() => setSelected((p) => (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]))} className="accent-[var(--color-brand-accent-pink)]" />
                        {f.name}
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              <button onClick={post} disabled={posting || (audience === "SELECTED" && selected.length === 0)} className="py-2.5 rounded-xl text-xs font-bold bg-[var(--color-brand-accent-pink)] text-white disabled:opacity-50">
                {posting ? "Posting..." : "Post story"}
              </button>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
};

export default Stories;
