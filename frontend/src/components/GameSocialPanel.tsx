import {
  ChevronDown,
  ChevronUp,
  Headphones,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Smile,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { GeoGamePlayer } from "../api";
import { TAUNT_EMOTE_MAP, TAUNT_EMOTES } from "../gameAudio";
import type { RoomChatMessage, RoomEmoteEvent } from "../useGameRoomRealtime";

interface GameVoiceBarProps {
  voiceEnabled: boolean;
  micMuted: boolean;
  voiceCount: number;
  soundMuted: boolean;
  onToggleVoice: () => void;
  onToggleMicMute: () => void;
  onToggleSoundMuted: () => void;
}

export function GameVoiceBar({
  voiceEnabled,
  micMuted,
  voiceCount,
  soundMuted,
  onToggleVoice,
  onToggleMicMute,
  onToggleSoundMuted,
}: GameVoiceBarProps) {
  return (
    <div className="geo-voice-bar">
      <button
        type="button"
        className={`practice-tool-btn pressable${voiceEnabled ? " voice-live" : ""}`}
        onClick={onToggleVoice}
        title={voiceEnabled ? "Leave voice chat" : "Join voice chat with the room"}
      >
        <Headphones size={13} />
        <span>
          {voiceEnabled
            ? `Voice On${voiceCount > 1 ? ` (${voiceCount})` : ""}`
            : `Voice${voiceCount > 0 ? ` (${voiceCount})` : ""}`}
        </span>
      </button>

      {voiceEnabled && (
        <button
          type="button"
          className={`icon-btn pressable${micMuted ? " mic-muted-btn" : ""}`}
          onClick={onToggleMicMute}
          title={micMuted ? "Unmute microphone" : "Mute microphone"}
          aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
        >
          {micMuted ? <MicOff size={14} /> : <Mic size={14} />}
        </button>
      )}

      <button
        type="button"
        className="icon-btn pressable"
        onClick={onToggleSoundMuted}
        title={soundMuted ? "Unmute emote sounds" : "Mute emote sounds"}
        aria-label={soundMuted ? "Unmute emote sounds" : "Mute emote sounds"}
      >
        {soundMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
      </button>
    </div>
  );
}

interface GameEmoteStageProps {
  emotes: RoomEmoteEvent[];
  myPlayerId: string | null;
}

/**
 * Floating Clash-style animated taunt popups on recipients' screens.
 */
export function GameEmoteStage({ emotes, myPlayerId }: GameEmoteStageProps) {
  return (
    <div className="geo-emote-stage" aria-live="polite">
      <AnimatePresence>
        {emotes.map((ev) => {
          const meta = TAUNT_EMOTE_MAP[ev.emote_id] || TAUNT_EMOTES[0];
          const isToMe =
            ev.is_private &&
            myPlayerId !== null &&
            ev.target_ids.includes(myPlayerId) &&
            ev.from_id !== myPlayerId;
          return (
            <motion.div
              key={ev.id}
              className="geo-emote-popup"
              style={{ borderColor: meta.accent }}
              initial={{ opacity: 0, scale: 0.55, y: -24, rotate: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.78, y: -16 }}
              transition={{ type: "spring", bounce: 0.36, duration: 0.42 }}
            >
              <span className="geo-emote-big-emoji">{meta.emoji}</span>
              <div className="geo-emote-popup-text">
                <div className="geo-emote-popup-meta">
                  <span
                    className="geo-player-dot"
                    style={{ background: ev.from_color }}
                  />
                  <strong>{ev.from_name}</strong>
                  {ev.is_private && (
                    <span className="geo-emote-target-tag">
                      <Lock size={10} />
                      {isToMe
                        ? "to You"
                        : `to ${ev.target_names.join(", ") || "player"}`}
                    </span>
                  )}
                </div>
                <div className="geo-emote-caption">{meta.caption}</div>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

interface GameSocialPanelProps {
  players: GeoGamePlayer[];
  myPlayerId: string | null;
  chatMessages: RoomChatMessage[];
  voiceError: string;
  onSendChat: (text: string, targetIds: string[]) => void;
  onSendEmote: (emoteId: string, targetIds: string[]) => void;
}

export function GameSocialPanel({
  players,
  myPlayerId,
  chatMessages,
  voiceError,
  onSendChat,
  onSendEmote,
}: GameSocialPanelProps) {
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [cooldown, setCooldown] = useState(false);
  const [emotesExpanded, setEmotesExpanded] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const otherPlayers = players.filter((p) => p.id !== myPlayerId);

  // Drop stale target IDs if someone left
  useEffect(() => {
    const validIds = new Set(otherPlayers.map((p) => p.id));
    setSelectedTargets((prev) => prev.filter((id) => validIds.has(id)));
  }, [players.length]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chatMessages.length]);

  const toggleTarget = (id: string) => {
    setSelectedTargets((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleEmoteClick = (emoteId: string) => {
    if (cooldown) return;
    onSendEmote(emoteId, selectedTargets);
    setCooldown(true);
    window.setTimeout(() => setCooldown(false), 650);
  };

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    onSendChat(chatInput, selectedTargets);
    setChatInput("");
  };

  return (
    <div className="geo-social-card">
      {voiceError && <p className="ai-prompt-status err">{voiceError}</p>}

      {/* Recipient Selector: Everyone OR specific player(s) */}
      <div className="geo-target-bar">
        <span className="geo-target-label">Send to:</span>
        <div className="geo-target-chips">
          <button
            type="button"
            className={`geo-mini-chip pressable${
              selectedTargets.length === 0 ? " active" : ""
            }`}
            onClick={() => setSelectedTargets([])}
          >
            Everyone
          </button>
          {otherPlayers.map((p) => {
            const active = selectedTargets.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                className={`geo-mini-chip pressable${active ? " active" : ""}`}
                onClick={() => toggleTarget(p.id)}
              >
                <span className="geo-player-dot" style={{ background: p.color }} />
                <span>{p.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Emote Pad (4 quick emotes + expandable "More" drawer) */}
      <div className="geo-side-section">
        <div className="geo-emote-head-row">
          <div className="discover-section-label">
            <Smile size={13} />
            <span>Emotes</span>
          </div>
          <button
            type="button"
            className="geo-emote-more-btn pressable"
            onClick={() => setEmotesExpanded((v) => !v)}
          >
            <span>
              {emotesExpanded
                ? "Less"
                : `More (+${TAUNT_EMOTES.length - 4})`}
            </span>
            {emotesExpanded ? (
              <ChevronUp size={13} />
            ) : (
              <ChevronDown size={13} />
            )}
          </button>
        </div>
        <div className="geo-emote-grid">
          {(emotesExpanded ? TAUNT_EMOTES : TAUNT_EMOTES.slice(0, 4)).map(
            (em) => (
              <button
                key={em.id}
                type="button"
                className="geo-emote-btn pressable"
                onClick={() => handleEmoteClick(em.id)}
                disabled={cooldown}
                title={em.caption}
              >
                <span className="geo-emote-btn-emoji">{em.emoji}</span>
                <span className="geo-emote-btn-label">{em.label}</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Live Room Chat (Apple iMessage-inspired bubbles + integrated pill composer) */}
      <div className="geo-side-section">
        <div className="discover-section-label">
          <MessageSquare size={13} />
          <span>Room Chat</span>
        </div>
        <div className="geo-chat-shell">
          <div className="geo-chat-feed">
            {chatMessages.length === 0 ? (
              <span className="geo-chat-empty">
                No messages yet — say hi!
              </span>
            ) : (
              chatMessages.map((m) => {
                const isMine = myPlayerId !== null && m.from_id === myPlayerId;
                return (
                  <div
                    key={m.id}
                    className={`geo-chat-row${isMine ? " is-mine" : " is-other"}`}
                  >
                    {!isMine && (
                      <div className="geo-chat-sender">
                        <span
                          className="geo-player-dot"
                          style={{ background: m.from_color }}
                        />
                        <span>{m.from_name}</span>
                        {m.is_private && (
                          <span className="geo-chat-priv-tag">
                            <Lock size={9} />
                            whisper
                          </span>
                        )}
                      </div>
                    )}
                    {isMine && m.is_private && (
                      <div className="geo-chat-sender is-mine">
                        <span className="geo-chat-priv-tag">
                          <Lock size={9} />
                          to {m.target_names.join(", ") || "private"}
                        </span>
                      </div>
                    )}
                    <div
                      className={`geo-chat-bubble${isMine ? " is-mine" : ""}${
                        m.is_private ? " is-private" : ""
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          <form className="geo-chat-composer" onSubmit={handleSubmitChat}>
            <input
              type="text"
              className="geo-chat-input"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={
                selectedTargets.length > 0
                  ? "Whisper to selected…"
                  : "Message room…"
              }
              maxLength={240}
            />
            <button
              type="submit"
              className="geo-chat-send pressable"
              disabled={!chatInput.trim()}
              aria-label="Send chat message"
            >
              <Send size={13} strokeWidth={2.3} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
