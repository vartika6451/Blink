"use client";

import React, { useEffect, useState } from "react";
import { Sparkles, Loader2 } from "lucide-react";
import { toast } from "react-hot-toast";
import Modal from "./Modal";
import api from "../utils/api";

const CONVERSATION_FEATURES = [
  { id: "summarize", label: "Summarize chat" },
  { id: "action_items", label: "Action items" },
  { id: "key_info", label: "Key information" },
  { id: "suggest_replies", label: "Suggest replies" },
];
const DRAFT_FEATURES = [
  { id: "grammar", label: "Fix grammar" },
  { id: "rewrite_professional", label: "Make professional" },
  { id: "rewrite_casual", label: "Make casual" },
];

const buttonClass =
  "px-3 py-2 rounded-xl text-[11px] font-bold border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors";

/**
 * Props: isOpen, onClose, conversationId, draftText, targetMessage ({id, text} | null),
 * onUseText(text) puts text into the composer as the user's own draft.
 */
const AiAssistModal = ({ isOpen, onClose, conversationId, draftText, targetMessage, onUseText }) => {
  const [status, setStatus] = useState(null); // { aiConsent, configured }
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [language, setLanguage] = useState("Spanish");

  useEffect(() => {
    if (!isOpen) return;
    setResult(null);
    api
      .get("/ai/status")
      .then((res) => setStatus(res.data))
      .catch(() => setStatus({ aiConsent: false, configured: false, error: true }));
  }, [isOpen]);

  const setConsent = async (value) => {
    try {
      const res = await api.put("/ai/settings", { aiConsent: value });
      setStatus(res.data);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update AI settings");
    }
  };

  const run = async (feature, extra = {}) => {
    setBusy(true);
    setResult(null);
    try {
      const res = await api.post("/ai/assist", { feature, conversationId, ...extra });
      setResult({ ...res.data, feature });
    } catch (err) {
      toast.error(err.response?.data?.message || "The AI assistant could not complete that");
    } finally {
      setBusy(false);
    }
  };

  const hasDraft = Boolean(draftText && draftText.trim());
  const canUse = result && (result.text || result.suggestions) && ["grammar", "rewrite_professional", "rewrite_casual", "translate", "suggest_replies"].includes(result.feature);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="AI Assistant" size="md">
      <div className="flex flex-col gap-4">
        {!status ? (
          <p className="text-xs text-gray-400">Loading...</p>
        ) : !status.configured ? (
          <p className="text-xs text-gray-500">
            The AI assistant is not configured on this server. An administrator needs to set GEMINI_API_KEY.
          </p>
        ) : !status.aiConsent ? (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-gray-600 dark:text-zinc-300 leading-relaxed">
              The assistant sends text to Google's Gemini service. Nothing is sent until you turn it on. Features that read a conversation
              work only when everyone in it (other than built-in bots) has turned the assistant on. You can turn it off at any time.
            </p>
            <button onClick={() => setConsent(true)} className={buttonClass}>
              I understand, turn on the AI assistant
            </button>
          </div>
        ) : (
          <>
            {conversationId && (
              <section>
                <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-2">This conversation</h4>
                <div className="flex flex-wrap gap-2">
                  {CONVERSATION_FEATURES.map((f) => (
                    <button key={f.id} disabled={busy} onClick={() => run(f.id)} className={buttonClass}>
                      {f.label}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section>
              <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-2">Your draft</h4>
              {!hasDraft && <p className="text-[11px] text-gray-400 mb-2">Type a message in the box first, then reopen this panel.</p>}
              <div className="flex flex-wrap gap-2 items-center">
                {DRAFT_FEATURES.map((f) => (
                  <button key={f.id} disabled={busy || !hasDraft} onClick={() => run(f.id, { text: draftText })} className={buttonClass}>
                    {f.label}
                  </button>
                ))}
                <input
                  aria-label="Translate to language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  maxLength={40}
                  className="w-28 px-2 py-2 rounded-xl text-[11px] border border-zinc-200 dark:border-zinc-700 bg-transparent"
                />
                <button
                  disabled={busy || !hasDraft || !language.trim()}
                  onClick={() => run("translate", { text: draftText, language })}
                  className={buttonClass}
                >
                  Translate
                </button>
              </div>
            </section>

            {targetMessage && (
              <section>
                <h4 className="text-[10px] font-bold uppercase text-gray-400 mb-2">Selected message</h4>
                <p className="text-[11px] text-gray-500 mb-2 truncate">"{targetMessage.text}"</p>
                <div className="flex flex-wrap gap-2">
                  <button disabled={busy} onClick={() => run("explain", { messageId: targetMessage.id })} className={buttonClass}>
                    Explain
                  </button>
                  <button
                    disabled={busy || !language.trim()}
                    onClick={() => run("translate", { messageId: targetMessage.id, language })}
                    className={buttonClass}
                  >
                    Translate to {language || "..."}
                  </button>
                </div>
              </section>
            )}

            {busy && (
              <div className="flex items-center gap-2 text-xs text-gray-400">
                <Loader2 size={14} className="animate-spin" /> Thinking...
              </div>
            )}

            {result && (
              <section aria-live="polite" className="rounded-2xl border border-violet-200 dark:border-violet-900 bg-violet-50/60 dark:bg-violet-950/20 p-4">
                <div className="flex items-center gap-1.5 text-[10px] font-bold text-violet-600 mb-2">
                  <Sparkles size={12} /> AI-generated. Check it before you rely on it.
                </div>
                {result.text && <p className="text-xs text-zinc-800 dark:text-zinc-100 whitespace-pre-wrap">{result.text}</p>}
                {result.suggestions && (
                  <ul className="flex flex-col gap-2">
                    {result.suggestions.map((s) => (
                      <li key={s}>
                        <button
                          onClick={() => {
                            onUseText(s);
                            onClose();
                          }}
                          className="w-full text-left text-xs px-3 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-violet-100 dark:border-violet-900 hover:border-violet-300"
                        >
                          {s}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {result.text && (
                  <div className="flex gap-2 mt-3">
                    <button
                      onClick={() => navigator.clipboard?.writeText(result.text).then(() => toast.success("Copied"))}
                      className={buttonClass}
                    >
                      Copy
                    </button>
                    {canUse && (
                      <button
                        onClick={() => {
                          onUseText(result.text);
                          onClose();
                        }}
                        className={buttonClass}
                      >
                        Use as my draft
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            <button onClick={() => setConsent(false)} className="self-start text-[10px] text-gray-400 underline">
              Turn off the AI assistant
            </button>
          </>
        )}
      </div>
    </Modal>
  );
};

export default AiAssistModal;
