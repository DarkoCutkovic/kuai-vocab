import {
  ArrowUpRight,
  BookOpen,
  Check,
  Compass,
  Link2,
  Loader2,
  MessageCircle,
  Play,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  aiAdjustGrammarPoint,
  mediaUrl,
  practiceFollowupApi,
  regenerateAudio,
} from "../api";
import { formatPracticeBadge } from "../fsrs";
import {
  mindmapNodeToGrammarPoint,
  type MyMindmapGroup,
  type MyMindmapNode,
} from "../mindmapStore";
import type { PracticeCardEntry } from "../practiceStore";
import type { AiSettings, GrammarExample, GrammarPoint } from "../types";
import { FormattedText } from "./FormattedText";

interface MyMindmapNodeModalProps {
  node: MyMindmapNode;
  group?: MyMindmapGroup;
  linkedCards: GrammarPoint[];
  practiceEntry: PracticeCardEntry | null;
  aiSettings: AiSettings;
  onUpdateNode: (updated: MyMindmapNode) => void;
  onDeleteNode: (id: number) => void;
  onTogglePractice: (id: number) => void;
  onPracticeNow: (id: number) => void;
  onInspectLinkedCard: (card: GrammarPoint) => void;
  onClose: () => void;
}

export function MyMindmapNodeModal({
  node,
  group,
  linkedCards,
  practiceEntry,
  aiSettings,
  onUpdateNode,
  onDeleteNode,
  onTogglePractice,
  onPracticeNow,
  onInspectLinkedCard,
  onClose,
}: MyMindmapNodeModalProps) {
  const [aiMode, setAiMode] = useState<"chat" | "edit">("chat");
  const [aiInput, setAiInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null
  );
  const [chatTurns, setChatTurns] = useState<
    Array<{ question: string; answer: string; examples: GrammarExample[] }>
  >([]);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const hasAiKey = aiSettings.apiKey.trim().length > 0;
  const inPractice = Boolean(practiceEntry);
  const practiceLabel = practiceEntry
    ? formatPracticeBadge(practiceEntry.fsrs)
    : "Add to Practice";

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

  const handleSpeak = async (zh: string, key: string) => {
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

  const handleAiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = aiInput.trim();
    if (!text || !hasAiKey || aiBusy) return;
    setAiBusy(true);
    setAiStatus(null);
    const asPoint = mindmapNodeToGrammarPoint(node, group ? [group] : []);
    try {
      if (aiMode === "chat") {
        const history = chatTurns.flatMap((t) => [
          { role: "user", content: t.question },
          { role: "assistant", content: t.answer },
        ]);
        const reply = await practiceFollowupApi(
          asPoint,
          node.intent,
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
          text,
          aiSettings
        );
        setChatTurns((prev) => [
          ...prev,
          { question: text, answer: reply.answer, examples: reply.examples || [] },
        ]);
        setAiInput("");
      } else {
        const res = await aiAdjustGrammarPoint(asPoint, text, aiSettings);
        onUpdateNode({
          ...node,
          title: res.point.short_title || node.title,
          pattern: res.point.pattern || node.pattern,
          summary: res.point.when_to_use || node.summary,
          how_to_use: res.point.how_to_use || node.how_to_use,
          examples: res.point.examples || node.examples,
          updatedAt: new Date().toISOString(),
        });
        setAiInput("");
        setAiStatus({ kind: "ok", text: res.summary });
      }
    } catch (err) {
      setAiStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "AI request failed",
      });
    } finally {
      setAiBusy(false);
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
        aria-label={node.title}
        className="grammar-modal-window"
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grammar-modal-header">
          <div className="grammar-sheet-badges">
            <span
              className="cluster-mini-pill"
              style={{ "--cluster-color": group?.color || "#0071e3" } as React.CSSProperties}
            >
              <span className="cluster-dot" />
              {group?.name || "My Mindmap"}
            </span>
          </div>
          <div className="grammar-modal-actions">
            <button
              type="button"
              className="practice-now-pill pressable"
              onClick={() => {
                onClose();
                onPracticeNow(node.id);
              }}
              title="Start an Express Yourself practice session on this topic"
            >
              <Play size={12} fill="currentColor" />
              <span>Practice</span>
            </button>
            <button
              type="button"
              className={`practice-toggle-btn pressable${inPractice ? " active" : ""}`}
              onClick={() => onTogglePractice(node.id)}
              title={
                inPractice
                  ? `${practiceLabel} in FSRS deck (click to remove)`
                  : "Add this topic to FSRS Practice Mode"
              }
            >
              {inPractice ? (
                <Check size={13} strokeWidth={2.5} />
              ) : (
                <Plus size={13} strokeWidth={2.5} />
              )}
              <span>{practiceLabel}</span>
            </button>
            <button
              type="button"
              className="icon-btn danger pressable"
              onClick={() => {
                onDeleteNode(node.id);
                onClose();
              }}
              title="Delete topic from My Mindmap"
              aria-label="Delete topic"
            >
              <Trash2 size={15} />
            </button>
            <button
              type="button"
              className="icon-btn pressable"
              onClick={onClose}
              aria-label="Close topic modal"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="grammar-modal-body">
          <div className="grammar-detail-hero">
            <p className="grammar-detail-cluster">My Mindmap Topic</p>
            <h2 className="grammar-detail-title">{node.title}</h2>
            {node.intent && <p className="mymap-modal-intent">{node.intent}</p>}
            {node.pattern && (
              <div className="grammar-detail-pattern">{node.pattern}</div>
            )}
          </div>

          {hasAiKey && (
            <section className="grammar-ai-box">
              <div className="grammar-ai-tabs" role="tablist">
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
                  <span>Edit Topic</span>
                </button>
              </div>

              {aiMode === "chat" && chatTurns.length > 0 && (
                <div className="practice-followup-thread" style={{ marginBottom: "0.55rem" }}>
                  {chatTurns.map((turn, idx) => (
                    <div key={idx} className="practice-followup-turn">
                      <div className="followup-q">{turn.question}</div>
                      <div className="followup-a">
                        <FormattedText text={turn.answer} />
                        {turn.examples.length > 0 && (
                          <div className="followup-examples">
                            {turn.examples.map((ex, j) => {
                              const k = `mchat-${idx}-${j}`;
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
                                    onClick={() => void handleSpeak(ex.zh, k)}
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
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                    placeholder={
                      aiMode === "chat"
                        ? "Ask a question about these structures…"
                        : "Ask AI to refine this summary, rules, or examples…"
                    }
                    disabled={aiBusy}
                  />
                  <button
                    type="submit"
                    className="ai-prompt-send pressable"
                    disabled={!aiInput.trim() || aiBusy}
                    aria-label="Send"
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

          {/* Synthesized Summary */}
          <section className="grammar-rule-card">
            <div className="grammar-rule-heading">
              <Compass size={15} strokeWidth={2.1} />
              <h3>Summary &amp; When to Use</h3>
            </div>
            <FormattedText text={node.summary} className="grammar-rule-text" />
          </section>

          {/* Formulas & Rules */}
          {node.how_to_use && (
            <section className="grammar-rule-card">
              <div className="grammar-rule-heading">
                <BookOpen size={15} strokeWidth={2.1} />
                <h3>Formulas &amp; Rules</h3>
              </div>
              <FormattedText text={node.how_to_use} className="grammar-rule-text" />
            </section>
          )}

          {/* Linked HSK Reference Cards */}
          {linkedCards.length > 0 && (
            <section className="mymap-linked-section">
              <div className="grammar-rule-heading" style={{ marginBottom: "0.55rem" }}>
                <Link2 size={15} strokeWidth={2.1} />
                <h3>Linked HSK Reference Cards ({linkedCards.length})</h3>
              </div>
              <div className="mymap-linked-list">
                {linkedCards.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="mymap-linked-card pressable"
                    onClick={() => onInspectLinkedCard(c)}
                  >
                    <span className="hsk-level-pill small">{c.hsk_level}</span>
                    <strong>{c.pattern}</strong>
                    <span className="mymap-linked-title">{c.short_title}</span>
                    <ArrowUpRight size={14} className="mymap-linked-arrow" />
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Diverse Examples */}
          {node.examples.length > 0 && (
            <section className="grammar-examples-section">
              <div className="grammar-rule-heading" style={{ marginBottom: "0.7rem" }}>
                <Sparkles size={15} strokeWidth={2.1} />
                <h3>Example Sentences ({node.examples.length})</h3>
              </div>
              <div className="grammar-examples-list">
                {node.examples.map((ex, idx) => {
                  const k = `ex-${idx}`;
                  return (
                    <div key={`${ex.zh}-${idx}`} className="grammar-example-item">
                      <div className="grammar-example-top">
                        <span className="grammar-example-zh">{ex.zh}</span>
                        <button
                          type="button"
                          className={`grammar-tts-btn pressable${
                            playingKey === k ? " playing" : ""
                          }`}
                          onClick={() => void handleSpeak(ex.zh, k)}
                          aria-label="Play pronunciation"
                        >
                          <Volume2 size={14} />
                        </button>
                      </div>
                      <div className="grammar-example-py">{ex.pinyin}</div>
                      <div className="grammar-example-en">{ex.en}</div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
