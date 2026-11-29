"use client";

import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from "react";
import { Phone, PhoneOff, Mic, MicOff, Video, VideoOff, Monitor } from "lucide-react";
import { toast } from "react-hot-toast";
import api from "../utils/api";
import Avatar from "./Avatar";
import { useSocket } from "../context/SocketContext";

const CallContext = createContext({ startCall: () => {}, callsAvailable: false });
export const useCalls = () => useContext(CallContext);

const END_REASONS = {
  HANGUP: "Call ended",
  REJECTED: "declined the call",
  NO_ANSWER: "didn't answer",
  CANCELLED: "Call cancelled",
  MISSED: "Missed call",
  PEER_DISCONNECTED: "Call ended: the other person lost connection",
};

const mediaErrorMessage = (err) => {
  switch (err?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone or camera access is blocked. Allow it in your browser's site settings and try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone or camera was found.";
    case "NotReadableError":
      return "Your microphone or camera is being used by another app.";
    default:
      return err?.message || "Could not access your microphone or camera.";
  }
};

const formatDuration = (seconds) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

const roundButton =
  "w-12 h-12 rounded-full flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white";

const CallProvider = ({ children }) => {
  const { send, subscribe } = useSocket();

  const [callsAvailable, setCallsAvailable] = useState(false);
  const [phase, setPhase] = useState("idle"); // idle | calling | incoming | connecting | active
  const [call, setCall] = useState(null); // { callId, peer, type, direction, conversationId }
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [remoteStream, setRemoteStream] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [devices, setDevices] = useState({ audio: [], video: [] });

  // Refs hold the live values that event handlers need without re-subscribing.
  const phaseRef = useRef("idle");
  const callRef = useRef(null);
  const pcRef = useRef(null);
  const localRef = useRef(null);
  const cameraTrackRef = useRef(null);
  const screenRef = useRef(null);
  const pendingCandidates = useRef([]);
  const restartedRef = useRef(false);
  const remoteVideoRef = useRef(null);
  const localVideoRef = useRef(null);

  useEffect(() => {
    setCallsAvailable(Boolean(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia));
  }, []);

  const updatePhase = (next) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const cleanup = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    localRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    screenRef.current = null;
    cameraTrackRef.current = null;
    pendingCandidates.current = [];
    restartedRef.current = false;
    callRef.current = null;
    setCall(null);
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraOff(false);
    setSharing(false);
    setReconnecting(false);
    setDuration(0);
    phaseRef.current = "idle";
    setPhase("idle");
  }, []);

  const signal = (payload) => send({ type: "CALL_SIGNAL", payload: { callId: callRef.current?.callId, signal: payload } });

  const getMedia = async (type) => {
    if (!window.isSecureContext && window.location.hostname !== "localhost") {
      throw new Error("Calls need a secure (https) connection.");
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === "video" });
      localRef.current = stream;
      cameraTrackRef.current = stream.getVideoTracks()[0] || null;
      setLocalStream(stream);
      navigator.mediaDevices.enumerateDevices().then((list) =>
        setDevices({ audio: list.filter((d) => d.kind === "audioinput"), video: list.filter((d) => d.kind === "videoinput") })
      );
      return stream;
    } catch (err) {
      throw new Error(mediaErrorMessage(err));
    }
  };

  const flushCandidates = async () => {
    const pc = pcRef.current;
    for (const c of pendingCandidates.current.splice(0)) {
      try {
        await pc.addIceCandidate(c);
      } catch (err) {
        console.warn("ICE candidate rejected:", err.message);
      }
    }
  };

  const createPeer = async () => {
    // Short-lived TURN credentials come from the server; none are stored in the client.
    const { data } = await api.get("/calls/ice-servers");
    const pc = new RTCPeerConnection({ iceServers: data.iceServers });
    pcRef.current = pc;
    localRef.current.getTracks().forEach((track) => pc.addTrack(track, localRef.current));

    pc.onicecandidate = (e) => {
      if (e.candidate) signal({ type: "candidate", candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => setRemoteStream(e.streams[0] || new MediaStream([e.track]));
    pc.onconnectionstatechange = async () => {
      const state = pc.connectionState;
      if (state === "connected") {
        setReconnecting(false);
        if (phaseRef.current !== "active") updatePhase("active");
      } else if (state === "disconnected") {
        setReconnecting(true); // browsers often recover on their own
      } else if (state === "failed") {
        // The caller tries one ICE restart; otherwise the call ends honestly.
        if (callRef.current?.direction === "outgoing" && !restartedRef.current) {
          restartedRef.current = true;
          try {
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            signal({ type: "offer", sdp: offer.sdp });
            return;
          } catch {
            /* fall through to ending the call */
          }
        }
        toast.error("The connection was lost");
        hangUp();
      }
    };
    return pc;
  };

  const handleSignal = async (sig) => {
    const pc = pcRef.current;
    if (!pc) return;
    try {
      if (sig.type === "offer") {
        await pc.setRemoteDescription({ type: "offer", sdp: sig.sdp });
        await flushCandidates();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        signal({ type: "answer", sdp: answer.sdp });
      } else if (sig.type === "answer") {
        await pc.setRemoteDescription({ type: "answer", sdp: sig.sdp });
        await flushCandidates();
      } else if (sig.type === "candidate" && sig.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(sig.candidate);
        else pendingCandidates.current.push(sig.candidate);
      }
    } catch (err) {
      console.error("Signal handling failed:", err);
      toast.error("The call could not be set up");
      hangUp();
    }
  };

  const startCall = useCallback(
    async (chat, type) => {
      if (phaseRef.current !== "idle") {
        toast("You are already in a call", { icon: "ℹ" });
        return;
      }
      callRef.current = { callId: null, peer: chat.user, type, direction: "outgoing", conversationId: chat.id };
      setCall(callRef.current);
      updatePhase("calling");
      try {
        await getMedia(type);
      } catch (err) {
        toast.error(err.message);
        cleanup();
        return;
      }
      if (!send({ type: "CALL_INVITE", payload: { conversationId: chat.id, callType: type } })) {
        toast.error("You are offline. Try again when you are reconnected.");
        cleanup();
      }
    },
    [send, cleanup]
  );

  const acceptCall = async () => {
    const current = callRef.current;
    try {
      await getMedia(current.type);
      await createPeer();
    } catch (err) {
      toast.error(err.message);
      send({ type: "CALL_REJECT", payload: { callId: current.callId } });
      cleanup();
      return;
    }
    updatePhase("connecting");
    send({ type: "CALL_ACCEPT", payload: { callId: current.callId } });
  };

  function hangUp() {
    const current = callRef.current;
    if (current?.callId) {
      const type = phaseRef.current === "calling" ? "CALL_CANCEL" : phaseRef.current === "incoming" ? "CALL_REJECT" : "CALL_END";
      send({ type, payload: { callId: current.callId } });
    }
    cleanup();
  }

  // Server events
  useEffect(() => {
    const unsubscribe = subscribe(async (event) => {
      const p = event.payload || {};
      const current = callRef.current;

      switch (event.type) {
        case "CALL_RINGING":
          if (phaseRef.current === "calling") {
            callRef.current = { ...current, callId: p.callId };
            setCall(callRef.current);
          }
          break;

        case "CALL_INCOMING":
          if (phaseRef.current !== "idle") return;
          callRef.current = { callId: p.callId, peer: p.from, type: p.callType, direction: "incoming", conversationId: p.conversationId };
          setCall(callRef.current);
          updatePhase("incoming");
          break;

        case "CALL_HANDLED":
          // Answered or declined in another tab or device.
          if (phaseRef.current === "incoming" && current?.callId === p.callId) cleanup();
          break;

        case "CALL_ACCEPTED":
          if (current?.callId !== p.callId) return;
          updatePhase("connecting");
          try {
            const pc = await createPeer();
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            signal({ type: "offer", sdp: offer.sdp });
          } catch (err) {
            console.error(err);
            toast.error("The call could not be set up");
            hangUp();
          }
          break;

        case "CALL_SIGNAL":
          if (current?.callId === p.callId) handleSignal(p.signal);
          break;

        case "CALL_ENDED": {
          if (current?.callId !== p.callId) return;
          const name = current.peer?.name || "The other person";
          const reason = END_REASONS[p.reason] || "Call ended";
          toast(["REJECTED", "NO_ANSWER"].includes(p.reason) ? `${name} ${reason}` : reason, { icon: "📞" });
          cleanup();
          break;
        }

        case "CALL_FAILED":
          toast.error(p.message || "The call could not be completed");
          if (phaseRef.current === "calling" && !callRef.current?.callId) cleanup();
          break;

        default:
          break;
      }
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribe, cleanup]);

  // Duration timer
  useEffect(() => {
    if (phase !== "active") return undefined;
    const started = Date.now();
    const timer = setInterval(() => setDuration(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // Attach streams to elements
  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
  }, [remoteStream, phase]);
  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
  }, [localStream, phase, sharing]);

  // Leaving the page ends the call promptly instead of waiting for the server grace period.
  useEffect(() => {
    const onUnload = () => {
      const current = callRef.current;
      if (current?.callId && phaseRef.current !== "incoming") send({ type: "CALL_END", payload: { callId: current.callId } });
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [send]);

  // Controls
  const toggleMute = () => {
    const next = !muted;
    localRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    cameraTrackRef.current && (cameraTrackRef.current.enabled = !next);
    setCameraOff(next);
  };

  const videoSender = () => pcRef.current?.getSenders().find((s) => s.track?.kind === "video" || s.track === null);

  const toggleShare = async () => {
    if (sharing) {
      await stopShare();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = display.getVideoTracks()[0];
      screenRef.current = display;
      await videoSender()?.replaceTrack(track);
      track.onended = stopShare;
      setSharing(true);
    } catch (err) {
      if (err.name !== "NotAllowedError") toast.error("Screen sharing is not available");
    }
  };

  async function stopShare() {
    screenRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current = null;
    await videoSender()?.replaceTrack(cameraTrackRef.current);
    setSharing(false);
  }

  const switchDevice = async (kind, deviceId) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ [kind]: { deviceId: { exact: deviceId } } });
      const track = stream.getTracks()[0];
      const old = localRef.current.getTracks().find((t) => t.kind === kind);
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === kind);
      await sender?.replaceTrack(track);
      old?.stop();
      localRef.current.removeTrack(old);
      localRef.current.addTrack(track);
      if (kind === "video") cameraTrackRef.current = track;
      track.enabled = kind === "audio" ? !muted : !cameraOff;
      setLocalStream(new MediaStream(localRef.current.getTracks()));
    } catch (err) {
      toast.error(mediaErrorMessage(err));
    }
  };

  const value = useMemo(() => ({ startCall, callsAvailable }), [startCall, callsAvailable]);
  const isVideo = call?.type === "video";
  const peerName = call?.peer?.name || "Blink user";

  return (
    <CallContext.Provider value={value}>
      {children}

      {phase === "incoming" && call && (
        <div role="alertdialog" aria-label={`Incoming ${call.type} call from ${peerName}`} className="fixed bottom-6 right-6 z-[60] w-80 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl shadow-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Avatar src={call.peer?.profileImage} username={peerName} size="md" className="rounded-full" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-zinc-800 dark:text-zinc-100 truncate">{peerName}</p>
              <p className="text-[11px] text-gray-500">Incoming {call.type} call...</p>
            </div>
          </div>
          <div className="flex gap-3">
            <button onClick={acceptCall} className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-2">
              <Phone size={14} /> Accept
            </button>
            <button onClick={hangUp} className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-2">
              <PhoneOff size={14} /> Decline
            </button>
          </div>
        </div>
      )}

      {(phase === "calling" || phase === "connecting" || phase === "active") && call && (
        <div role="dialog" aria-label={`${call.type} call with ${peerName}`} className="fixed inset-0 z-[60] bg-zinc-950 text-white flex flex-col">
          <div className="text-center pt-8">
            <h2 className="text-lg font-bold">{peerName}</h2>
            <p className="text-xs text-zinc-400 mt-1" aria-live="polite">
              {phase === "calling" && (call.callId ? "Ringing..." : "Starting call...")}
              {phase === "connecting" && "Connecting..."}
              {phase === "active" && (reconnecting ? "Reconnecting..." : formatDuration(duration))}
            </p>
          </div>

          <div className="flex-1 relative flex items-center justify-center p-4 min-h-0">
            <video ref={remoteVideoRef} autoPlay playsInline className={`max-h-full max-w-full rounded-2xl bg-zinc-900 ${isVideo && remoteStream ? "" : "hidden"}`} />
            {!(isVideo && remoteStream) && (
              <div className="flex flex-col items-center gap-4">
                <Avatar src={call.peer?.profileImage} username={peerName} size="lg" className="rounded-full" />
                {phase === "active" && !isVideo && <p className="text-xs text-zinc-400">Voice call</p>}
              </div>
            )}
            {isVideo && localStream && (
              <video ref={localVideoRef} autoPlay playsInline muted className={`absolute bottom-6 right-6 w-32 sm:w-44 rounded-xl border border-zinc-700 bg-zinc-900 ${cameraOff && !sharing ? "opacity-30" : ""}`} />
            )}
          </div>

          {phase === "active" && (devices.audio.length > 1 || devices.video.length > 1) && (
            <div className="flex flex-wrap justify-center gap-3 px-4 pb-3 text-[11px] text-zinc-300">
              {devices.audio.length > 1 && (
                <label className="flex items-center gap-2">
                  Microphone
                  <select onChange={(e) => switchDevice("audio", e.target.value)} className="bg-zinc-800 rounded-lg px-2 py-1 max-w-[180px]">
                    {devices.audio.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Microphone"}</option>)}
                  </select>
                </label>
              )}
              {isVideo && devices.video.length > 1 && (
                <label className="flex items-center gap-2">
                  Camera
                  <select onChange={(e) => switchDevice("video", e.target.value)} className="bg-zinc-800 rounded-lg px-2 py-1 max-w-[180px]">
                    {devices.video.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Camera"}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}

          <div className="flex items-center justify-center gap-4 pb-8">
            <button onClick={toggleMute} aria-label={muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={muted} className={`${roundButton} ${muted ? "bg-white text-zinc-900" : "bg-zinc-800 hover:bg-zinc-700"}`}>
              {muted ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
            {isVideo && (
              <>
                <button onClick={toggleCamera} aria-label={cameraOff ? "Turn camera on" : "Turn camera off"} aria-pressed={cameraOff} className={`${roundButton} ${cameraOff ? "bg-white text-zinc-900" : "bg-zinc-800 hover:bg-zinc-700"}`}>
                  {cameraOff ? <VideoOff size={18} /> : <Video size={18} />}
                </button>
                {phase === "active" && typeof navigator !== "undefined" && navigator.mediaDevices?.getDisplayMedia && (
                  <button onClick={toggleShare} aria-label={sharing ? "Stop sharing screen" : "Share screen"} aria-pressed={sharing} className={`${roundButton} ${sharing ? "bg-white text-zinc-900" : "bg-zinc-800 hover:bg-zinc-700"}`}>
                    <Monitor size={18} />
                  </button>
                )}
              </>
            )}
            <button onClick={hangUp} aria-label={phase === "active" ? "End call" : "Cancel call"} className={`${roundButton} bg-red-500 hover:bg-red-600`}>
              <PhoneOff size={18} />
            </button>
          </div>
        </div>
      )}
    </CallContext.Provider>
  );
};

export default CallProvider;
