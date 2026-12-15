import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  HelpCircle,
  KeyRound,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { HoverVocabSentence } from "./HoverVocabSentence";

interface HowToUseModalProps {
  onNavigate: (target: "cards" | "grammar" | "practice" | "settings") => void;
  onClose: () => void;
}

const STEPS = [
  { id: "why", label: "Why" },
  { id: "learn", label: "Cards & Map" },
  { id: "practice", label: "Practice" },
  { id: "setup", label: "Setup" },
] as const;

const DEMO_HINTS = [
  { word: "shoulder", zh: "肩膀", pinyin: "jiānbǎng", meaning: "shoulder" },
  { word: "lift", zh: "搬", pinyin: "bān", meaning: "to lift / move" },
  { word: "box", zh: "箱子", pinyin: "xiāngzi", meaning: "box" },
];

export function HowToUseModal({ onNavigate, onClose }: HowToUseModalProps) {
  const [stepIdx, setStepIdx] = useState(0);
  // Step 1 interactive state
  const [compareMode, setCompareMode] = useState<"old" | "kuai">("kuai");
  // Step 2 interactive state
  const [demoTab, setDemoTab] = useState<"anki" | "grammar">("anki");
  const [showRelated, setShowRelated] = useState(false);
  // Step 3 interactive state
  const [demoRated, setDemoRated] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") {
        setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const jumpTo = (target: "cards" | "grammar" | "practice" | "settings") => {
    onClose();
    onNavigate(target);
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
        aria-label="How to use Kuai Vocab"
        className="grammar-modal-window guide-modal-window"
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grammar-modal-header">
          <div className="settings-title-row">
            <HelpCircle size={17} strokeWidth={2} style={{ color: "var(--accent)" }} />
            <h2>How to Use</h2>
          </div>
          <button
            type="button"
            className="icon-btn pressable"
            onClick={onClose}
            aria-label="Close guide"
          >
            <X size={18} />
          </button>
        </div>

        <div className="guide-tabs" role="tablist">
          {STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={idx === stepIdx}
              className={`guide-tab pressable${idx === stepIdx ? " active" : ""}`}
              onClick={() => setStepIdx(idx)}
            >
              <span className="guide-tab-num">{idx + 1}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        <div className="grammar-modal-body guide-body">
          <AnimatePresence mode="wait">
            {stepIdx === 0 && (
              <motion.div
                key="why"
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ type: "spring", bounce: 0, duration: 0.22 }}
                className="guide-step-content"
              >
                <h3 className="guide-title">Speak it, don&apos;t just recognize it.</h3>
                <p className="guide-lead">
                  Most flashcards only test recognition. Kuai Vocab trains you to reach for
                  the right Chinese structure when you actually have something to say.
                </p>

                <div className="guide-demo-box">
                  <div className="guide-demo-toggle">
                    <button
                      type="button"
                      className={`guide-mini-pill pressable${compareMode === "old" ? " active" : ""}`}
                      onClick={() => setCompareMode("old")}
                    >
                      Typical Flashcard
                    </button>
                    <button
                      type="button"
                      className={`guide-mini-pill pressable${compareMode === "kuai" ? " active" : ""}`}
                      onClick={() => setCompareMode("kuai")}
                    >
                      Kuai Vocab
                    </button>
                  </div>

                  {compareMode === "old" ? (
                    <div className="guide-demo-card muted">
                      <div className="guide-demo-big">会 / 能 = can</div>
                      <p className="guide-demo-sub">
                        You memorize one translation, then freeze in real conversation.
                      </p>
                    </div>
                  ) : (
                    <div className="guide-demo-card">
                      <div className="guide-demo-line">
                        <strong>1.</strong> I learned to swim last summer.{" "}
                        <span className="guide-demo-tag">learned skill → 会</span>
                      </div>
                      <div className="guide-demo-line">
                        <strong>2.</strong> My leg hurts, so I can&apos;t swim today.{" "}
                        <span className="guide-demo-tag">physical → 能</span>
                      </div>
                      <p className="guide-demo-sub">
                        Fresh scenarios every review. AI grades grammar &amp; naturalness.
                      </p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {stepIdx === 1 && (
              <motion.div
                key="learn"
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ type: "spring", bounce: 0, duration: 0.22 }}
                className="guide-step-content"
              >
                <h3 className="guide-title">Anki Vocab + 593 HSK Grammar Cards</h3>

                <div className="guide-demo-box">
                  <div className="guide-demo-toggle">
                    <button
                      type="button"
                      className={`guide-mini-pill pressable${demoTab === "anki" ? " active" : ""}`}
                      onClick={() => setDemoTab("anki")}
                    >
                      Anki Card Creator
                    </button>
                    <button
                      type="button"
                      className={`guide-mini-pill pressable${demoTab === "grammar" ? " active" : ""}`}
                      onClick={() => setDemoTab("grammar")}
                    >
                      HSK Grammar Map
                    </button>
                  </div>

                  {demoTab === "anki" ? (
                    <div className="guide-demo-card">
                      <div className="guide-kv">
                        <span>Type</span>
                        <strong>炒</strong> or <strong>stir-fry</strong> (single or batch)
                      </div>
                      <div className="guide-kv">
                        <span>Auto-fills</span>
                        Pinyin · meaning · natural sentence · TTS audio · photo
                      </div>
                      <div className="guide-kv">
                        <span>Export</span>
                        1-click <code>.apkg</code> straight into your HSK Anki deck
                      </div>
                      <button
                        type="button"
                        className="guide-try-btn pressable"
                        onClick={() => jumpTo("cards")}
                      >
                        <span>Open Anki Card Creator</span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="guide-demo-card">
                      <div className="guide-demo-line">
                        <span className="hsk-level-pill small">HSK4</span>{" "}
                        <strong>要是</strong> — &ldquo;If...&rdquo; (casual spoken)
                      </div>
                      <div className="guide-demo-actions-inline">
                        <button
                          type="button"
                          className="find-related-btn pressable"
                          onClick={() => setShowRelated((v) => !v)}
                        >
                          {showRelated ? "Hide related" : "Try: Find related cards"}
                        </button>
                      </div>
                      {showRelated && (
                        <div className="guide-related-pop">
                          Found <strong>HSK3 · 如果</strong> (neutral &ldquo;if&rdquo;) &amp;{" "}
                          <strong>HSK5 · 假如</strong> (hypothetical). Click <em>Ask Tutor</em> or{" "}
                          <em>Edit Card</em> to contrast them!
                        </div>
                      )}
                      <button
                        type="button"
                        className="guide-try-btn pressable"
                        onClick={() => jumpTo("grammar")}
                      >
                        <span>Open HSK Grammar</span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {stepIdx === 2 && (
              <motion.div
                key="practice"
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ type: "spring", bounce: 0, duration: 0.22 }}
                className="guide-step-content"
              >
                <h3 className="guide-title">Try the Practice Flow right here</h3>
                <p className="guide-lead">
                  Add cards via <strong>+ Practice</strong>, set your daily goal, and practice
                  expressing English prompts in Chinese.
                </p>

                <div className="guide-demo-box">
                  <div className="guide-demo-card">
                    <span className="guide-micro-label">
                      1. Hover or tap underlined words for hints:
                    </span>
                    <div className="practice-sentence-en" style={{ margin: "0.35rem 0 0.75rem" }}>
                      <HoverVocabSentence
                        text="My shoulder hurts, so I can't lift this box."
                        hints={DEMO_HINTS}
                      />
                    </div>

                    <span className="guide-micro-label">
                      2. After AI grades your Chinese, rate with FSRS:
                    </span>
                    <div className="fsrs-rating-grid" style={{ marginTop: "0.45rem" }}>
                      {[
                        { label: "Again", ivl: "1m", cls: "rate-1" },
                        { label: "Hard", ivl: "5m", cls: "rate-2" },
                        { label: "Good", ivl: "10m", cls: "rate-3" },
                        { label: "Easy", ivl: "4d", cls: "rate-4" },
                      ].map((r) => (
                        <button
                          key={r.label}
                          type="button"
                          className={`fsrs-rate-btn ${r.cls} pressable${
                            demoRated === r.label ? " suggested" : ""
                          }`}
                          onClick={() => setDemoRated(`${r.label} (${r.ivl})`)}
                        >
                          <span className="fsrs-rate-interval">{r.ivl}</span>
                          <span className="fsrs-rate-label">{r.label}</span>
                        </button>
                      ))}
                    </div>
                    {demoRated && (
                      <div className="guide-rated-confirm">
                        <Check size={13} strokeWidth={2.5} />
                        <span>Scheduled next review: {demoRated}</span>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className="guide-try-btn pressable"
                  onClick={() => jumpTo("practice")}
                >
                  <span>Open Practice Mode</span>
                  <ChevronRight size={14} />
                </button>
              </motion.div>
            )}

            {stepIdx === 3 && (
              <motion.div
                key="setup"
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ type: "spring", bounce: 0, duration: 0.22 }}
                className="guide-step-content"
              >
                <h3 className="guide-title">2 things to know</h3>

                <div className="guide-bullets">
                  <div className="guide-bullet-card">
                    <div className="guide-bullet-head">
                      <KeyRound size={14} className="guide-bullet-icon" />
                      <strong>Add your AI key (bottom left)</strong>
                    </div>
                    <p>
                      DeepSeek, OpenAI, Gemini, or custom. Stored only in your browser.
                      Unlocks <strong>AI Fix</strong>, <strong>Ask Tutor</strong>,{" "}
                      <strong>Add Grammar</strong>, and <strong>Practice Mode</strong>.
                    </p>
                  </div>

                  <div className="guide-bullet-card">
                    <div className="guide-bullet-head">
                      <Check size={14} className="guide-bullet-icon" />
                      <strong>Your FSRS progress is saved locally</strong>
                    </div>
                    <p>
                      Survives server restarts &amp; deploys. Use{" "}
                      <strong>Backup / Restore</strong> in Practice Mode to move devices.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  className="deck-save-btn pressable"
                  style={{ alignSelf: "flex-start" }}
                  onClick={() => jumpTo("settings")}
                >
                  <KeyRound size={14} />
                  <span>Open AI Settings</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="guide-footer">
          <button
            type="button"
            className="practice-tool-btn pressable"
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            disabled={stepIdx === 0}
          >
            <ArrowLeft size={14} />
            <span>Back</span>
          </button>

          <div className="guide-dots" aria-hidden="true">
            {STEPS.map((s, idx) => (
              <span
                key={s.id}
                className={`guide-dot${idx === stepIdx ? " active" : ""}`}
              />
            ))}
          </div>

          {stepIdx < STEPS.length - 1 ? (
            <button
              type="button"
              className="deck-save-btn pressable"
              onClick={() => setStepIdx((i) => i + 1)}
            >
              <span>Next</span>
              <ArrowRight size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="deck-save-btn pressable"
              onClick={onClose}
            >
              <span>Done</span>
            </button>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
