import { useCallback, useEffect, useRef, useState } from "react";
import { postGeoChatApi, postGeoEmoteApi } from "./api";
import { playEarthquakeSadTrumpet, playEmoteSound } from "./gameAudio";

export interface RoomEarthquakeEvent {
  id: string;
  penalty: number;
  affected_count?: number;
  total_players?: number;
  emoji?: string;
  eyebrow?: string;
  title?: string;
  reason?: string;
  ts: number;
}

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
    { urls: "stun:stun.cloudflare.com:3478" },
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
  const [activeEarthquake, setActiveEarthquake] =
    useState<RoomEarthquakeEvent | null>(null);

  // Voice chat state
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [voicePeers, setVoicePeers] = useState<string[]>([]);
  const [voiceError, setVoiceError] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const soundMutedRef = useRef(soundMuted);
  soundMutedRef.current = soundMuted;

  const voiceEnabledRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const seenEmotesRef = useRef<Set<string>>(new Set());
  const seenQuakesRef = useRef<Set<string>>(new Set());

  const triggerEarthquakeDedup = useCallback((item: RoomEarthquakeEvent) => {
    if (!item || !item.id || seenQuakesRef.current.has(item.id)) return;
    seenQuakesRef.current.add(item.id);
    if (!soundMutedRef.current) {
      playEarthquakeSadTrumpet();
    }
    setActiveEarthquake(item);
    window.setTimeout(() => {
      setActiveEarthquake((cur) => (cur?.id === item.id ? null : cur));
    }, 4600);
  }, []);

  const appendChatDedup = useCallback((items: RoomChatMessage[]) => {
    if (!items || items.length === 0) return;
    setChatMessages((prev) => {
      const map = new Map<string, RoomChatMessage>();
      for (const m of prev) map.set(m.id, m);
      for (const m of items) map.set(m.id, m);
      return Array.from(map.values())
        .sort((a, b) => a.ts - b.ts)
        .slice(-80);
    });
  }, []);

  const triggerEmoteDedup = useCallback(
    (item: RoomEmoteEvent) => {
      if (!item || !item.id || seenEmotesRef.current.has(item.id)) return;
      if (playerId && item.from_id === playerId) return;
      seenEmotesRef.current.add(item.id);
      if (!soundMutedRef.current) {
        playEmoteSound(item.emote_id);
      }
      setActiveEmotes((prev) => [...prev.slice(-4), item]);
      window.setTimeout(() => {
        setActiveEmotes((prev) => prev.filter((e) => e.id !== item.id));
      }, 3400);
    },
    [playerId]
  );

  const closePeer = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pcsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    const el = audioElsRef.current.get(peerId);
    if (el) {
      el.pause();
      el.srcObject = null;
      el.remove();
      audioElsRef.current.delete(peerId);
    }
  }, []);

  const teardownVoice = useCallback(() => {
    voiceEnabledRef.current = false;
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
      return true;
    }
    return false;
  }, []);

  const flushPendingIce = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(peerId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(peerId);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // ignore stale candidate
      }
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
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        let audio = audioElsRef.current.get(peerId);
        if (!audio) {
          audio = document.createElement("audio");
          audio.autoplay = true;
          audio.muted = false;
          audio.setAttribute("playsinline", "true");
          audio.style.display = "none";
          document.body.appendChild(audio);
          audioElsRef.current.set(peerId, audio);
        }
        audio.srcObject = stream;
        audio.play().catch(() => {
          // Browser may require a click if autoplay was blocked — retry on next user pointerdown
          const unlock = () => {
            audio?.play().catch(() => {});
            window.removeEventListener("pointerdown", unlock);
          };
          window.addEventListener("pointerdown", unlock, { once: true });
        });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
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
          appendChatDedup([msg as unknown as RoomChatMessage]);
        } else if (mtype === "emote") {
          triggerEmoteDedup(msg as unknown as RoomEmoteEvent);
        } else if (mtype === "earthquake") {
          triggerEarthquakeDedup(msg as unknown as RoomEarthquakeEvent);
        } else if (mtype === "voice_peers") {
          const peers = Array.isArray(msg.peers) ? (msg.peers as string[]) : [];
          setVoicePeers(peers);
          const leftId = typeof msg.left_id === "string" ? msg.left_id : null;
          if (leftId) closePeer(leftId);

          // Initiate WebRTC offers deterministically (lexicographically smaller playerId offers)
          if (voiceEnabledRef.current && localStreamRef.current) {
            for (const otherId of peers) {
              if (otherId === playerId) continue;
              if (playerId < otherId && !pcsRef.current.has(otherId)) {
                try {
                  const pc = getOrCreatePc(otherId);
                  const offer = await pc.createOffer({
                    offerToReceiveAudio: true,
                    offerToReceiveVideo: false,
                  });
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
            // Reset any stale PC before accepting a fresh offer
            if (pcsRef.current.has(fromId)) {
              const existing = pcsRef.current.get(fromId)!;
              if (existing.signalingState !== "stable") {
                closePeer(fromId);
              }
            }
            const pc = getOrCreatePc(fromId);
            await pc.setRemoteDescription(
              new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit)
            );
            await flushPendingIce(fromId, pc);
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
              await flushPendingIce(fromId, pc);
            } catch {
              // ignore
            }
          }
        } else if (mtype === "rtc_ice" && voiceEnabledRef.current) {
          const fromId = String(msg.from_id || "");
          if (!fromId || !msg.payload) return;
          const cand = msg.payload as RTCIceCandidateInit;
          const pc = pcsRef.current.get(fromId);
          if (pc && pc.remoteDescription && pc.remoteDescription.type) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // ignore
            }
          } else {
            // Queue ICE candidate until remoteDescription is set!
            const arr = pendingIceRef.current.get(fromId) || [];
            arr.push(cand);
            pendingIceRef.current.set(fromId, arr);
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
  }, [
    code,
    playerId,
    appendChatDedup,
    closePeer,
    flushPendingIce,
    getOrCreatePc,
    sendWs,
    teardownVoice,
    triggerEarthquakeDedup,
    triggerEmoteDedup,
  ]);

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
      // Set ref synchronously BEFORE sending voice_join so incoming voice_peers immediately negotiates!
      voiceEnabledRef.current = true;
      setVoiceEnabled(true);
      setMicMuted(false);
      const sent = sendWs({ type: "voice_join" });
      if (!sent) {
        setVoiceError("Connecting to room voice server…");
      }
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
    async (text: string, targetIds: string[]) => {
      const clean = text.trim();
      if (!clean || !code || !playerId) return;
      try {
        const created = await postGeoChatApi(code, playerId, clean, targetIds);
        if (created && created.id) {
          appendChatDedup([created as RoomChatMessage]);
        }
      } catch {
        sendWs({ type: "chat", text: clean, target_ids: targetIds });
      }
    },
    [code, playerId, appendChatDedup, sendWs]
  );

  const sendEmote = useCallback(
    async (emoteId: string, targetIds: string[]) => {
      if (!code || !playerId) return;
      try {
        await postGeoEmoteApi(code, playerId, emoteId, targetIds);
      } catch {
        sendWs({ type: "emote", emote_id: emoteId, target_ids: targetIds });
      }
    },
    [code, playerId, sendWs]
  );

  const syncFromPolledState = useCallback(
    (
      polledChat?: RoomChatMessage[],
      polledEmotes?: RoomEmoteEvent[],
      polledQuakes?: RoomEarthquakeEvent[]
    ) => {
      if (polledChat && polledChat.length > 0) {
        appendChatDedup(polledChat);
      }
      if (polledEmotes && polledEmotes.length > 0) {
        for (const em of polledEmotes) {
          triggerEmoteDedup(em);
        }
      }
      if (polledQuakes && polledQuakes.length > 0) {
        for (const eq of polledQuakes) {
          triggerEarthquakeDedup(eq);
        }
      }
    },
    [appendChatDedup, triggerEarthquakeDedup, triggerEmoteDedup]
  );

  return {
    wsConnected,
    chatMessages,
    activeEmotes,
    activeEarthquake,
    dismissEarthquake: () => setActiveEarthquake(null),
    voiceEnabled,
    micMuted,
    voicePeers,
    voiceError,
    toggleVoiceChat,
    toggleMicMute,
    sendChat,
    sendEmote,
    syncFromPolledState,
  };
}
