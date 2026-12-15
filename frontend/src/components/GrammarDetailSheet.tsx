import { ArrowUpRight, BookOpen, Check, Compass, Loader2, MessageCircle, Plus, Search, Send, Sparkles, Star, Volume2, Wand2, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  aiAdjustGrammarPoint,
  mediaUrl,
  practiceFollowupApi,
  regenerateAudio,
  type ReferencedGrammarCard,
} from "../api";
import { formatPracticeBadge } from "../fsrs";
import type { PracticeCardEntry } from "../practiceStore";
import type { AiSettings, GrammarExample, GrammarPoint } from "../types";
import { FormattedText } from "./FormattedText";

interface GrammarDetailSheetProps {
  point: GrammarPoint;
  starred: boolean;
  practiceEntry?: PracticeCardEntry | null;
  aiSettings: AiSettings;
  onUpdatePoint: (updated: GrammarPoint) => void;
  onToggleStar: (id: number) => void;
  onTogglePractice?: (id: number) => void;
  onOpenRelatedCard?: (id: number) => void;
  onClose: () => void;
}

export function GrammarDetailSheet({
  point,
  starred,
  practiceEntry = null,
  aiSettings,
  onUpdatePoint,
  onToggleStar,
  onTogglePractice,
  onOpenRelatedCard,
  onClose,
}: GrammarDetailSheetProps) {
  const inPractice = Boolean(practiceEntry);
  const practiceLabel = practiceEntry
    ? formatPracticeBadge(practiceEntry.fsrs)
    : "Add to Practice";
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [loadingIdx, setLoadingIdx] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [aiMode, setAiMode] = useState<"chat" | "edit">("chat");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [chatTurns, setChatTurns] = useState<
    Array<{
      question: string;
      answer: string;
      referencedCards: ReferencedGrammarCard[];
      examples: GrammarExample[];
    }>
  >([]);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const hasAiKey = aiSettings.apiKey.trim().length > 0;

  useEffect(() => {
    setChatTurns([]);
    setAiStatus(null);
    setAiPrompt("");
  }, [point.id]);

  const sendChatQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || !hasAiKey || aiBusy) return;
    setAiMode("chat");
    setAiBusy(true);
    setAiStatus(null);
    try {
      const history = chatTurns.flatMap((t) => [
        { role: "user", content: t.question },
        { role: "assistant", content: t.answer },
      ]);
      const reply = await practiceFollowupApi(
        point,
        "",
        "",
        {
          verdict: "great",
          feedback: "",
          corrected_zh: "",
          corrected_pinyin: "",
          corrected_en: "",
          suggested_rating: 3,
        },
        history,
        q,
        aiSettings
      );
      setChatTurns((prev) => [
        ...prev,
        {
          question: q,
          answer: reply.answer,
          referencedCards: reply.referenced_cards || [],
          examples: reply.examples || [],
        },
      ]);
      setAiPrompt("");
    } catch (err) {
      setAiStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "AI request failed",
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleAiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const instr = aiPrompt.trim();
    if (!instr || !hasAiKey || aiBusy) return;
    if (aiMode === "chat") {
      await sendChatQuestion(instr);
      return;
    }
    setAiBusy(true);
    setAiStatus(null);
    try {
      const res = await aiAdjustGrammarPoint(point, instr, aiSettings);
      onUpdatePoint(res.point);
      if (res.also_updated && res.also_updated.length > 0) {
        for (const extra of res.also_updated) {
          onUpdatePoint(extra);
        }
      }
      setAiPrompt("");
      setAiStatus({ kind: "ok", text: res.summary });
    } catch (err) {
      setAiStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "AI request failed",
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleSpeakText = async (zh: string, key: string) => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (playingKey === key) {
      setPlayingKey(null);
      return;
    }
    setPlayingKey(key);
    try {
      const res = await regenerateAudio(zh, "sentence");
      const audio = new Audio(mediaUrl(res.filename));
      audioRef.current = audio;
      audio.onended = () => setPlayingKey(null);
      audio.onerror = () => setPlayingKey(null);
      await audio.play();
    } catch {
      setPlayingKey(null);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [onClose]);

  const handleSpeakExample = async (zh: string, idx: number) => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (playingIdx === idx) {
      setPlayingIdx(null);
      return;
    }
    setLoadingIdx(idx);
    try {
      const res = await regenerateAudio(zh, "sentence");
      const audio = new Audio(mediaUrl(res.filename));
      audioRef.current = audio;
      audio.onended = () => setPlayingIdx(null);
      audio.onerror = () => setPlayingIdx(null);
      setPlayingIdx(idx);
      await audio.play();
    } catch {
      setPlayingIdx(null);
    } finally {
      setLoadingIdx(null);
    }
  };

  return (
    <motion.div
      className="grammar-modal-scrim"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={point.short_title}
        className="grammar-modal-window"
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grammar-modal-header">
          <div className="grammar-sheet-badges">
            <span className="hsk-level-pill">{point.hsk_level}</span>
            <span
              className="cluster-mini-pill"
              style={{ "--cluster-color": point.cluster_color } as React.CSSProperties}
            >
              <span className="cluster-dot" />
              {point.cluster_name}
            </span>
          </div>
          <div className="grammar-modal-actions">
            {onTogglePractice && (
              <button
                type="button"
                className={`practice-toggle-btn pressable${inPractice ? " active" : ""}`}
                onClick={() => onTogglePractice(point.id)}
                title={
                  inPractice
                    ? "In Grammar Practice deck (click to remove)"
                    : "Add to Grammar Practice deck"
                }
              >
                {inPractice ? <Check size={13} strokeWidth={2.5} /> : <Plus size={13} strokeWidth={2.5} />}
                <span>{practiceLabel}</span>
              </button>
            )}
            <button
              type="button"
              className={`star-btn pressable${starred ? " starred" : ""}`}
              onClick={() => onToggleStar(point.id)}
              aria-label={starred ? "Remove star" : "Star grammar point"}
              title={starred ? "Unstar" : "Star for practice"}
            >
              <Star size={16} fill={starred ? "currentColor" : "none"} />
            </button>
            <button
              type="button"
              className="icon-btn pressable"
              onClick={onClose}
              aria-label="Close grammar detail"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="grammar-modal-body">
          <div className="grammar-detail-hero">
            <p className="grammar-detail-cluster">{point.subcategory}</p>
            <h2 className="grammar-detail-title">{point.short_title}</h2>
            <div className="grammar-detail-pattern">{point.pattern}</div>
          </div>

          {hasAiKey && (
            <section className="grammar-ai-box">
              <div className="grammar-ai-header-row">
                <div className="grammar-ai-tabs" role="tablist" aria-label="AI Assistant Mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={aiMode === "chat"}
                    className={`grammar-ai-tab pressable${aiMode === "chat" ? " active" : ""}`}
                    onClick={() => {
                      setAiMode("chat");
                      setAiStatus(null);
                    }}
                  >
                    <MessageCircle size={13} />
                    <span>Ask Tutor</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={aiMode === "edit"}
                    className={`grammar-ai-tab pressable${aiMode === "edit" ? " active" : ""}`}
                    onClick={() => {
                      setAiMode("edit");
                      setAiStatus(null);
                    }}
                  >
                    <Wand2 size={13} />
                    <span>Edit Card</span>
                  </button>
                </div>

                <button
                  type="button"
                  className="find-related-btn pressable"
                  disabled={aiBusy}
                  onClick={() =>
                    void sendChatQuestion(
                      "Search my existing cards for similar or contrasting grammar topics and explain how they differ."
                    )
                  }
                  title="Search your HSK & custom cards for similar grammar points and compare them"
                >
                  <Search size={12} />
                  <span>Find related cards</span>
                </button>
              </div>

              {aiMode === "chat" && chatTurns.length > 0 && (
                <div className="practice-followup-thread" style={{ marginBottom: "0.55rem" }}>
                  {chatTurns.map((turn, idx) => (
                    <div key={idx} className="practice-followup-turn">
                      <div className="followup-q">{turn.question}</div>
                      <div className="followup-a">
                        <FormattedText text={turn.answer} />
                        {turn.referencedCards.length > 0 && (
                          <div className="ref-card-chips">
                            {turn.referencedCards.map((rc) => (
                              <button
                                key={rc.id}
                                type="button"
                                className="ref-card-chip pressable"
                                onClick={() => onOpenRelatedCard?.(rc.id)}
                                title={`Open ${rc.hsk_level} · ${rc.pattern}`}
                              >
                                <span className="hsk-level-pill small">{rc.hsk_level}</span>
                                <strong>{rc.pattern}</strong>
                                <span>{rc.short_title}</span>
                                {onOpenRelatedCard && <ArrowUpRight size={12} />}
                              </button>
                            ))}
                          </div>
                        )}
                        {turn.examples.length > 0 && (
                          <div className="followup-examples">
                            {turn.examples.map((ex, j) => {
                              const k = `chat-${idx}-${j}`;
                              return (
                                <div key={k} className="followup-ex-row">
                                  <div>
                                    <div className="followup-ex-zh">{ex.zh}</div>
                                    <div className="grammar-example-py">{ex.pinyin}</div>
                                    <div className="grammar-example-en">{ex.en}</div>
                                  </div>
                                  <button
                                    type="button"
                                    className={`grammar-tts-btn pressable${
                                      playingKey === k ? " playing" : ""
                                    }`}
                                    onClick={() => void handleSpeakText(ex.zh, k)}
                                    aria-label="Play pronunciation"
                                  >
                                    <Volume2 size={13} />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAiSubmit} className="ai-prompt-card">
                <div className="ai-prompt-form">
                  {aiMode === "chat" ? (
                    <MessageCircle size={14} className="ai-prompt-icon" />
                  ) : (
                    <Wand2 size={14} className="ai-prompt-icon" />
                  )}
                  <input
                    type="text"
                    className="ai-prompt-input"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder={
                      aiMode === "chat"
                        ? "Ask a question about this grammar (e.g. difference from 了, when to use it)…"
                        : "Ask AI to edit this card (e.g. more casual examples, add a mistake tip)…"
                    }
                    disabled={aiBusy}
                  />
                  <button
                    type="submit"
                    className="ai-prompt-send pressable"
                    disabled={!aiPrompt.trim() || aiBusy}
                    aria-label={aiMode === "chat" ? "Send question" : "Apply AI edit"}
                  >
                    {aiBusy ? <Loader2 size={14} className="spin" /> : <Send size={13} />}
                  </button>
                </div>
                {aiStatus && (
                  <p className={`ai-prompt-status${aiStatus.kind === "err" ? " err" : ""}`}>
                    {aiStatus.text}
                  </p>
                )}
              </form>
            </section>
          )}

          <section className="grammar-rule-card">
            <div className="grammar-rule-heading">
              <Compass size={15} strokeWidth={2.1} />
              <h3>When to Use</h3>
            </div>
            <FormattedText text={point.when_to_use} className="grammar-rule-text" />
          </section>

          <section className="grammar-rule-card">
            <div className="grammar-rule-heading">
              <BookOpen size={15} strokeWidth={2.1} />
              <h3>How to Use &amp; Rules</h3>
            </div>
            <FormattedText text={point.how_to_use} className="grammar-rule-text" />
          </section>

          <section className="grammar-examples-section">
            <div className="grammar-rule-heading" style={{ marginBottom: "0.7rem" }}>
              <Sparkles size={15} strokeWidth={2.1} />
              <h3>Example Sentences ({point.examples.length})</h3>
            </div>
            <div className="grammar-examples-list">
              {point.examples.map((ex, idx) => (
                <div key={`${ex.zh}-${idx}`} className="grammar-example-item">
                  <div className="grammar-example-top">
                    <span className="grammar-example-zh">{ex.zh}</span>
                    <button
                      type="button"
                      className={`grammar-tts-btn pressable${
                        playingIdx === idx ? " playing" : ""
                      }`}
                      onClick={() => handleSpeakExample(ex.zh, idx)}
                      aria-label="Play Mandarin pronunciation"
                      title="Play Mandarin pronunciation"
                    >
                      {loadingIdx === idx ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <Volume2 size={14} />
                      )}
                    </button>
                  </div>
                  <div className="grammar-example-py">{ex.pinyin}</div>
                  <div className="grammar-example-en">{ex.en}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </motion.div>
    </motion.div>
  );
}
