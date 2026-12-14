import { BookOpen, Check, Compass, Loader2, Plus, Send, Sparkles, Star, Volume2, Wand2, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { aiAdjustGrammarPoint, mediaUrl, regenerateAudio } from "../api";
import { formatPracticeBadge } from "../fsrs";
import type { PracticeCardEntry } from "../practiceStore";
import type { AiSettings, GrammarPoint } from "../types";

interface GrammarDetailSheetProps {
  point: GrammarPoint;
  starred: boolean;
  practiceEntry?: PracticeCardEntry | null;
  aiSettings: AiSettings;
  onUpdatePoint: (updated: GrammarPoint) => void;
  onToggleStar: (id: number) => void;
  onTogglePractice?: (id: number) => void;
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
  onClose,
}: GrammarDetailSheetProps) {
  const inPractice = Boolean(practiceEntry);
  const practiceLabel = practiceEntry
    ? formatPracticeBadge(practiceEntry.fsrs)
    : "Add to Practice";
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [loadingIdx, setLoadingIdx] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const hasAiKey = aiSettings.apiKey.trim().length > 0;

  const handleAiAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const instr = aiPrompt.trim();
    if (!instr || !hasAiKey || aiBusy) return;
    setAiBusy(true);
    setAiStatus(null);
    try {
      const res = await aiAdjustGrammarPoint(point, instr, aiSettings);
      onUpdatePoint(res.point);
      setAiPrompt("");
      setAiStatus({ kind: "ok", text: res.summary });
    } catch (err) {
      setAiStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not adjust grammar note",
      });
    } finally {
      setAiBusy(false);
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
            <section className="ai-prompt-card">
              <form onSubmit={handleAiAdjust} className="ai-prompt-form">
                <Wand2 size={14} className="ai-prompt-icon" />
                <input
                  type="text"
                  className="ai-prompt-input"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Ask AI to adjust this grammar note (e.g. more casual examples, add tip)…"
                  disabled={aiBusy}
                />
                <button
                  type="submit"
                  className="ai-prompt-send pressable"
                  disabled={!aiPrompt.trim() || aiBusy}
                  aria-label="Apply AI adjustment"
                >
                  {aiBusy ? <Loader2 size={14} className="spin" /> : <Send size={13} />}
                </button>
              </form>
              {aiStatus && (
                <p className={`ai-prompt-status${aiStatus.kind === "err" ? " err" : ""}`}>
                  {aiStatus.text}
                </p>
              )}
            </section>
          )}

          <section className="grammar-rule-card">
            <div className="grammar-rule-heading">
              <Compass size={15} strokeWidth={2.1} />
              <h3>When to Use</h3>
            </div>
            <p className="grammar-rule-text">{point.when_to_use}</p>
          </section>

          <section className="grammar-rule-card">
            <div className="grammar-rule-heading">
              <BookOpen size={15} strokeWidth={2.1} />
              <h3>How to Use &amp; Rules</h3>
            </div>
            <p className="grammar-rule-text">{point.how_to_use}</p>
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
