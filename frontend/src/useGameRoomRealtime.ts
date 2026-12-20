import { useCallback, useEffect, useRef, useState } from "react";
import { playEmoteSound } from "./gameAudio";

export interface RoomChatMessage {
  id: string;
  from_id: string;
  from_name: string;
  from_color: string;
  text: string;
  is_private: boolean;
  target_ids: string[];
  target_names: string[];
  ts: number;
}

export interface RoomEmoteEvent {
  id: string;
  emote_id: string;
  from_id: string;
  from_name: string;
  from_color: string;
  is_private: boolean;
  target_ids: string[];
  target_names: string[];
  ts: number;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

function buildWsUrl(code: string, playerId: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/game/${encodeURIComponent(
    code
  )}/${encodeURIComponent(playerId)}`;
}

export function useGameRoomRealtime(
  code: string | null,
  playerId: string | null,
  soundMuted: boolean
) {
  const [wsConnected, setWsConnected] = useState(false);
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [activeEmotes, setActiveEmotes] = useState<RoomEmoteEvent[]>([]);

  // Voice chat state
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [voicePeers, setVoicePeers] = useState<string[]>([]);
  const [voiceError, setVoiceError] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const soundMutedRef = useRef(soundMuted);
  soundMutedRef.current = soundMuted;

  const voiceEnabledRef = useRef(false);
  voiceEnabledRef.current = voiceEnabled;

  const localStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  const closePeer = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      pc.close();
      pcsRef.current.delete(peerId);
    }
    const el = audioElsRef.current.get(peerId);
    if (el) {
      el.pause();
      el.srcObject = null;
      audioElsRef.current.delete(peerId);
    }
  }, []);

  const teardownVoice = useCallback(() => {
    for (const pid of Array.from(pcsRef.current.keys())) {
      closePeer(pid);
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setVoiceEnabled(false);
    setMicMuted(false);
  }, [closePeer]);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const getOrCreatePc = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(peerId, pc);

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendWs({
            type: "rtc_ice",
            target_id: peerId,
            payload: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (!stream) return;
        let audio = audioElsRef.current.get(peerId);
        if (!audio) {
          audio = new Audio();
          audio.autoplay = true;
          audioElsRef.current.set(peerId, audio);
        }
        audio.srcObject = stream;
        audio.play().catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === "failed" ||
          pc.connectionState === "closed" ||
          pc.connectionState === "disconnected"
        ) {
          closePeer(peerId);
        }
      };

      return pc;
    },
    [closePeer, sendWs]
  );

  // Connect WebSocket for the active room
  useEffect(() => {
    if (!code || !playerId) {
      setChatMessages([]);
      setActiveEmotes([]);
      setVoicePeers([]);
      teardownVoice();
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      const ws = new WebSocket(buildWsUrl(code, playerId));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setWsConnected(true);
        if (voiceEnabledRef.current) {
          ws.send(JSON.stringify({ type: "voice_join" }));
        }
      };

      ws.onmessage = async (ev) => {
        if (cancelled) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        const mtype = String(msg.type || "");

        if (mtype === "chat") {
          const item = msg as unknown as RoomChatMessage;
          setChatMessages((prev) => [...prev.slice(-79), item]);
        } else if (mtype === "emote") {
          const item = msg as unknown as RoomEmoteEvent;
          if (!soundMutedRef.current) {
            playEmoteSound(item.emote_id);
          }
          setActiveEmotes((prev) => [...prev.slice(-4), item]);
          window.setTimeout(() => {
            setActiveEmotes((prev) => prev.filter((e) => e.id !== item.id));
          }, 3400);
        } else if (mtype === "voice_peers") {
          const peers = Array.isArray(msg.peers) ? (msg.peers as string[]) : [];
          setVoicePeers(peers);
          const leftId = typeof msg.left_id === "string" ? msg.left_id : null;
          if (leftId) closePeer(leftId);

          // If we have voice enabled, initiate offers to peers whose ID > ours (deterministic glare-free mesh)
          if (voiceEnabledRef.current && localStreamRef.current) {
            for (const otherId of peers) {
              if (otherId === playerId) continue;
              if (playerId < otherId && !pcsRef.current.has(otherId)) {
                try {
                  const pc = getOrCreatePc(otherId);
                  const offer = await pc.createOffer();
                  await pc.setLocalDescription(offer);
                  sendWs({
                    type: "rtc_offer",
                    target_id: otherId,
                    payload: pc.localDescription,
                  });
                } catch {
                  // ignore individual peer negotiation error
                }
              }
            }
          }
        } else if (mtype === "rtc_offer" && voiceEnabledRef.current) {
          const fromId = String(msg.from_id || "");
          if (!fromId || !msg.payload) return;
          try {
            const pc = getOrCreatePc(fromId);
            await pc.setRemoteDescription(
              new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit)
            );
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendWs({
              type: "rtc_answer",
              target_id: fromId,
              payload: pc.localDescription,
            });
          } catch {
            // ignore
          }
        } else if (mtype === "rtc_answer" && voiceEnabledRef.current) {
          const fromId = String(msg.from_id || "");
          const pc = pcsRef.current.get(fromId);
          if (pc && msg.payload) {
            try {
              await pc.setRemoteDescription(
                new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit)
              );
            } catch {
              // ignore
            }
          }
        } else if (mtype === "rtc_ice" && voiceEnabledRef.current) {
          const fromId = String(msg.from_id || "");
          const pc = pcsRef.current.get(fromId);
          if (pc && msg.payload) {
            try {
              await pc.addIceCandidate(
                new RTCIceCandidate(msg.payload as RTCIceCandidateInit)
              );
            } catch {
              // ignore
            }
          }
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      teardownVoice();
    };
  }, [code, playerId, closePeer, getOrCreatePc, sendWs, teardownVoice]);

  const toggleVoiceChat = useCallback(async () => {
    setVoiceError("");
    if (voiceEnabledRef.current) {
      sendWs({ type: "voice_leave" });
      teardownVoice();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setVoiceError("Voice chat requires microphone access over HTTPS or localhost.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      localStreamRef.current = stream;
      setVoiceEnabled(true);
      setMicMuted(false);
      sendWs({ type: "voice_join" });
    } catch {
      setVoiceError("Microphone permission denied.");
    }
  }, [sendWs, teardownVoice]);

  const toggleMicMute = useCallback(() => {
    if (!localStreamRef.current) return;
    setMicMuted((prev) => {
      const next = !prev;
      for (const track of localStreamRef.current!.getAudioTracks()) {
        track.enabled = !next;
      }
      return next;
    });
  }, []);

  const sendChat = useCallback(
    (text: string, targetIds: string[]) => {
      const clean = text.trim();
      if (!clean) return;
      sendWs({ type: "chat", text: clean, target_ids: targetIds });
    },
    [sendWs]
  );

  const sendEmote = useCallback(
    (emoteId: string, targetIds: string[]) => {
      sendWs({ type: "emote", emote_id: emoteId, target_ids: targetIds });
    },
    [sendWs]
  );

  return {
    wsConnected,
    chatMessages,
    activeEmotes,
    voiceEnabled,
    micMuted,
    voicePeers,
    voiceError,
    toggleVoiceChat,
    toggleMicMute,
    sendChat,
    sendEmote,
  };
}
