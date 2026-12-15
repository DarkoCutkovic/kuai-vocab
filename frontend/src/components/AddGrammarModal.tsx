import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Check,
  Compass,
  KeyRound,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import {
  aiAdjustGrammarPoint,
  generateGrammarDraftApi,
  type GrammarDuplicateMatch,
} from "../api";
import type { AiSettings, GrammarClusterSummary, GrammarPoint } from "../types";
import { FormattedText } from "./FormattedText";

interface AddGrammarModalProps {
  mode?: "grammar" | "practice";
  clusters: GrammarClusterSummary[];
  customPoints: GrammarPoint[];
  practiceIds?: Set<number>;
  aiSettings: AiSettings;
  onSave: (point: GrammarPoint, alsoAddToPractice: boolean) => void;
  onAddExistingToPractice?: (id: number) => void;
  onOpenExisting: (id: number) => void;
  onClose: () => void;
}

export function AddGrammarModal({
  mode = "grammar",
  clusters,
  customPoints,
  practiceIds,
  aiSettings,
  onSave,
  onAddExistingToPractice,
  onOpenExisting,
  onClose,
}: AddGrammarModalProps) {
  const isPracticeMode = mode === "practice";
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState("");
  const [draft, setDraft] = useState<GrammarPoint | null>(null);
  const [duplicate, setDuplicate] = useState<GrammarDuplicateMatch | null>(null);
  const [ignoreDuplicate, setIgnoreDuplicate] = useState(false);

  const [adjustInput, setAdjustInput] = useState("");
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustStatus, setAdjustStatus] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const hasAiKey = aiSettings.apiKey.trim().length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = prompt.trim();
    if (!q || !hasAiKey || generating) return;
    setGenerating(true);
    setGenError("");
    setAdjustStatus(null);
    setDuplicate(null);
    setIgnoreDuplicate(false);
    try {
      const res = await generateGrammarDraftApi(q, aiSettings, customPoints);
      setDraft({ ...res.draft, hsk_level: "Additional", hsk_order: 8 });
      setDuplicate(res.duplicate || null);
    } catch (err) {
      setGenError(
        err instanceof Error ? err.message : "Could not generate grammar draft."
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleAdjustDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const instr = adjustInput.trim();
    if (!instr || !draft || !hasAiKey || adjustBusy) return;
    setAdjustBusy(true);
    setAdjustStatus(null);
    try {
      const res = await aiAdjustGrammarPoint(draft, instr, aiSettings);
      setDraft({
        ...res.point,
        hsk_level: "Additional",
        hsk_order: 8,
      });
      setAdjustInput("");
      setAdjustStatus({ kind: "ok", text: res.summary });
    } catch (err) {
      setAdjustStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not adjust draft.",
      });
    } finally {
      setAdjustBusy(false);
    }
  };

  const handleChangeCluster = (clusterId: string) => {
    if (!draft) return;
    const found = clusters.find((c) => c.id === clusterId);
    if (!found) return;
    setDraft({
      ...draft,
      cluster_id: found.id,
      cluster_name: found.name,
      cluster_color: found.color,
    });
  };

  const handleCommit = (alsoPractice: boolean) => {
    if (!draft) return;
    onSave({ ...draft, hsk_level: "Additional", hsk_order: 8 }, alsoPractice);
    onClose();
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
        aria-label="Add Grammar Point"
        className="grammar-modal-window"
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grammar-modal-header">
          <div className="grammar-sheet-badges">
            <span className="hsk-level-pill">
              {isPracticeMode ? "Practice Stack" : "Additional"}
            </span>
            <span style={{ fontWeight: 650, fontSize: "0.95rem" }}>
              {isPracticeMode ? "Add Grammar to Practice" : "Add Grammar Point"}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn pressable"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="grammar-modal-body">
          {!hasAiKey ? (
            <div className="practice-key-banner">
              <div className="practice-key-banner-left">
                <KeyRound size={17} />
                <div>
                  <strong>AI API key required</strong>
                  <p>
                    Add an API key in AI Settings (bottom left) to generate and refine new
                    grammar cards.
                  </p>
                </div>
              </div>
            </div>
          ) : !draft ? (
            <form onSubmit={handleGenerate} className="add-grammar-form">
              <label className="practice-answer-label" htmlFor="new-grammar-prompt">
                {isPracticeMode
                  ? "What grammar point or topic do you want to add to your learning stack?"
                  : "What grammar point, structure, or nuance do you want to add?"}
              </label>
              <textarea
                id="new-grammar-prompt"
                className="practice-textarea"
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleGenerate(e);
                  }
                }}
                placeholder="e.g. 差一点没 + verb, 来不及, or 'difference between 刚 and 刚才'…"
                autoFocus
                disabled={generating}
              />
              {genError && <p className="ai-prompt-status err">{genError}</p>}
              <div className="practice-answer-actions">
                <span className="practice-shortcut-hint">
                  {isPracticeMode
                    ? "Checks existing HSK cards first, or drafts a new one if missing"
                    : "AI will draft rules, 3 examples, and propose a category"}
                </span>
                <button
                  type="submit"
                  className="primary-btn pressable"
                  disabled={!prompt.trim() || generating}
                >
                  {generating ? (
                    <>
                      <Loader2 size={15} className="spin" />
                      <span>{isPracticeMode ? "Checking…" : "Drafting…"}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} />
                      <span>{isPracticeMode ? "Find or Draft" : "Generate Draft"}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : duplicate && !ignoreDuplicate ? (
            <div className="draft-duplicate-card">
              <div className="draft-duplicate-head">
                <AlertCircle size={18} />
                <strong>
                  {isPracticeMode
                    ? "We already have a grammar card for this!"
                    : "This grammar point already exists!"}
                </strong>
              </div>
              <div className="draft-duplicate-match">
                <span className="hsk-level-pill small">{duplicate.hsk_level}</span>
                <span className="draft-duplicate-pattern">{duplicate.pattern}</span>
                <span className="draft-duplicate-title">{duplicate.short_title}</span>
              </div>
              <p className="draft-duplicate-reason">
                {duplicate.reason ||
                  "This existing card already covers that structure. You can add it straight to Practice Mode or open it to add your specific use-case."}
              </p>
              <div className="draft-duplicate-actions">
                {isPracticeMode && onAddExistingToPractice ? (
                  <>
                    {practiceIds?.has(duplicate.id) ? (
                      <span className="practice-toggle-btn active">
                        <Check size={13} strokeWidth={2.5} />
                        <span>Already in Practice</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="deck-save-btn pressable"
                        onClick={() => {
                          onAddExistingToPractice(duplicate.id);
                          onClose();
                        }}
                      >
                        <Plus size={14} strokeWidth={2.5} />
                        <span>Add to Practice Stack</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="practice-tool-btn pressable"
                      onClick={() => {
                        onClose();
                        onOpenExisting(duplicate.id);
                      }}
                    >
                      <span>Inspect Card</span>
                      <ArrowUpRight size={13} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="deck-save-btn pressable"
                    onClick={() => {
                      onClose();
                      onOpenExisting(duplicate.id);
                    }}
                  >
                    <span>Open Existing Card</span>
                    <ArrowUpRight size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="deck-reset-btn pressable"
                  onClick={() => setIgnoreDuplicate(true)}
                >
                  Create Separate Card Anyway
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Proposed Category & Subcategory */}
              <div className="draft-category-bar">
                <div className="draft-cat-field">
                  <label className="settings-label" htmlFor="draft-cluster">
                    Proposed Category
                  </label>
                  <select
                    id="draft-cluster"
                    className="grammar-cluster-select"
                    value={draft.cluster_id}
                    onChange={(e) => handleChangeCluster(e.target.value)}
                  >
                    {clusters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="draft-cat-field">
                  <label className="settings-label" htmlFor="draft-subcat">
                    Subcategory
                  </label>
                  <input
                    id="draft-subcat"
                    type="text"
                    className="field-input-sm"
                    value={draft.subcategory}
                    onChange={(e) =>
                      setDraft({ ...draft, subcategory: e.target.value })
                    }
                  />
                </div>
              </div>

              {/* Draft Card Preview */}
              <div className="grammar-detail-hero">
                <p className="grammar-detail-cluster">
                  Additional · {draft.cluster_name}
                </p>
                <h2 className="grammar-detail-title">{draft.short_title}</h2>
                <div className="grammar-detail-pattern">{draft.pattern}</div>
              </div>

              {/* Common AI Adjust Prompt Bar */}
              <section className="ai-prompt-card">
                <form onSubmit={handleAdjustDraft} className="ai-prompt-form">
                  <Wand2 size={14} className="ai-prompt-icon" />
                  <input
                    type="text"
                    className="ai-prompt-input"
                    value={adjustInput}
                    onChange={(e) => setAdjustInput(e.target.value)}
                    placeholder="Ask AI to adjust this draft (e.g. simpler examples, add nuance)…"
                    disabled={adjustBusy}
                  />
                  <button
                    type="submit"
                    className="ai-prompt-send pressable"
                    disabled={!adjustInput.trim() || adjustBusy}
                    aria-label="Adjust draft with AI"
                  >
                    {adjustBusy ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Send size={13} />
                    )}
                  </button>
                </form>
                {adjustStatus && (
                  <p
                    className={`ai-prompt-status${
                      adjustStatus.kind === "err" ? " err" : ""
                    }`}
                  >
                    {adjustStatus.text}
                  </p>
                )}
              </section>

              <section className="grammar-rule-card">
                <div className="grammar-rule-heading">
                  <Compass size={15} strokeWidth={2.1} />
                  <h3>When to Use</h3>
                </div>
                <FormattedText text={draft.when_to_use} className="grammar-rule-text" />
              </section>

              <section className="grammar-rule-card">
                <div className="grammar-rule-heading">
                  <BookOpen size={15} strokeWidth={2.1} />
                  <h3>How to Use &amp; Rules</h3>
                </div>
                <FormattedText text={draft.how_to_use} className="grammar-rule-text" />
              </section>

              <section className="grammar-examples-section">
                <div className="grammar-rule-heading" style={{ marginBottom: "0.7rem" }}>
                  <Sparkles size={15} strokeWidth={2.1} />
                  <h3>Example Sentences ({draft.examples.length})</h3>
                </div>
                <div className="grammar-examples-list">
                  {draft.examples.map((ex, idx) => (
                    <div key={`${ex.zh}-${idx}`} className="grammar-example-item">
                      <div className="grammar-example-zh">{ex.zh}</div>
                      <div className="grammar-example-py">{ex.pinyin}</div>
                      <div className="grammar-example-en">{ex.en}</div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Save Actions */}
              <div className="draft-footer-actions">
                <button
                  type="button"
                  className="deck-reset-btn pressable"
                  onClick={() => {
                    setDraft(null);
                    setAdjustStatus(null);
                  }}
                >
                  Start Over
                </button>
                <div className="draft-footer-right">
                  {isPracticeMode ? (
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      onClick={() => handleCommit(true)}
                    >
                      <Plus size={14} strokeWidth={2.5} />
                      <span>Create &amp; Add to Practice</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="practice-tool-btn active pressable"
                        onClick={() => handleCommit(true)}
                      >
                        <Plus size={14} />
                        <span>Save &amp; Practice</span>
                      </button>
                      <button
                        type="button"
                        className="deck-save-btn pressable"
                        onClick={() => handleCommit(false)}
                      >
                        <Check size={14} strokeWidth={2.5} />
                        <span>Save Card</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
