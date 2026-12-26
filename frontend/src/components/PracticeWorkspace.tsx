import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Download,
  Flame,
  KeyRound,
  Loader2,
  MessageCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  evaluatePracticeAnswerApi,
  fetchGrammarPoints,
  fetchGrammarSummary,
  generatePracticePromptApi,
  mediaUrl,
  practiceFollowupApi,
  regenerateAudio,
  type PracticeEvaluation,
  type PracticePrompt,
} from "../api";
import {
  isFsrsCardDue,
  MIN_OPTIMIZE_REVIEWS,
  optimizeFsrsWeights,
  previewFsrsRatings,
  type FsrsRating,
} from "../fsrs";
import {
  mindmapNodeToGrammarPoint,
  type MyMindmapState,
} from "../mindmapStore";
import {
  countReviewedToday,
  exportPracticeJson,
  parsePracticeBackup,
  PRACTICE_DECK_NAME,
  type PracticeDeckState,
} from "../practiceStore";
import type {
  AiSettings,
  GrammarClusterSummary,
  GrammarExample,
  GrammarPoint,
} from "../types";
import { AddGrammarModal } from "./AddGrammarModal";
import { FormattedText } from "./FormattedText";
import { GrammarDetailSheet } from "./GrammarDetailSheet";
import {
  CUSTOM_GRAMMAR_STORAGE_KEY,
  loadCustomGrammarPoints,
} from "./GrammarWorkspace";
import { HoverVocabSentence } from "./HoverVocabSentence";

interface PracticeWorkspaceProps {
  deckState: PracticeDeckState;
  myMindmap?: MyMindmapState;
  focusCardId?: number | null;
  onClearFocusCard?: () => void;
  aiSettings: AiSettings;
  onRateCard: (grammarId: number, rating: FsrsRating) => void;
  onAddCard: (grammarId: number) => void;
  onRemoveCard: (grammarId: number) => void;
  onResetCard: (grammarId: number) => void;
  onResetAllProgress: () => void;
  onSetDailyLimit: (limit: number) => void;
  onSetRetention: (retention: number) => void;
  onApplyOptimizedWeights: (weights: number[], reviewCount: number) => void;
  onResetFsrsWeights: () => void;
  onImportDeck: (next: PracticeDeckState) => void;
  onOpenSettings: () => void;
}

interface FollowupTurn {
  question: string;
  answer: string;
  examples: GrammarExample[];
}

const VERDICT_META: Record<
  PracticeEvaluation["verdict"],
  { label: string; cls: string }
> = {
  great: { label: "Natural & Accurate", cls: "verdict-great" },
  almost: { label: "Almost There", cls: "verdict-almost" },
  needs_work: { label: "Needs Adjustment", cls: "verdict-fix" },
};

export function PracticeWorkspace({
  deckState,
  myMindmap,
  focusCardId = null,
  onClearFocusCard,
  aiSettings,
  onRateCard,
  onAddCard,
  onRemoveCard,
  onResetCard,
  onResetAllProgress,
  onSetDailyLimit,
  onSetRetention,
  onApplyOptimizedWeights,
  onResetFsrsWeights,
  onImportDeck,
  onOpenSettings,
}: PracticeWorkspaceProps) {
  const [pointsMap, setPointsMap] = useState<Map<number, GrammarPoint>>(new Map());
  const [clusters, setClusters] = useState<GrammarClusterSummary[]>([]);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [fsrsOpen, setFsrsOpen] = useState(false);
  const [optMessage, setOptMessage] = useState<string | null>(null);
  const [loadingDb, setLoadingDb] = useState(true);

  // Active review session state
  const [sessionQueue, setSessionQueue] = useState<number[] | null>(null);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const [promptLoading, setPromptLoading] = useState(false);
  const [promptError, setPromptError] = useState("");
  const [activePrompt, setActivePrompt] = useState<PracticePrompt | null>(null);
  const [promptAdjustInput, setPromptAdjustInput] = useState("");
  const [promptAdjusting, setPromptAdjusting] = useState(false);

  const [userAnswer, setUserAnswer] = useState("");
  const [evaluating, setEvaluating] = useState(false);
  const [evalError, setEvalError] = useState("");
  const [evaluation, setEvaluation] = useState<PracticeEvaluation | null>(null);

  // Follow-up AI chat after reveal
  const [followupInput, setFollowupInput] = useState("");
  const [followupBusy, setFollowupBusy] = useState(false);
  const [followupError, setFollowupError] = useState("");
  const [followupTurns, setFollowupTurns] = useState<FollowupTurn[]>([]);

  const [inspectPoint, setInspectPoint] = useState<GrammarPoint | null>(null);
  const [deckInspectorOpen, setDeckInspectorOpen] = useState(false);

  useEffect(() => {
    if (!deckInspectorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !inspectPoint) {
        setConfirmResetAll(false);
        setDeckInspectorOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deckInspectorOpen, inspectPoint]);
  const [deckSearch, setDeckSearch] = useState("");
  const [deckFilter, setDeckFilter] = useState<"all" | "due" | "new" | "active">("all");
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [recentlyResetId, setRecentlyResetId] = useState<number | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null
  );
  const [playingText, setPlayingText] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const prevIntentionsRef = useRef<Record<number, string[]>>({});
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const hasAiKey = aiSettings.apiKey.trim().length > 0;

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchGrammarPoints(), fetchGrammarSummary()])
      .then(([pts, sum]) => {
        if (cancelled) return;
        const map = new Map<number, GrammarPoint>();
        for (const p of pts) map.set(p.id, p);
        for (const cp of loadCustomGrammarPoints()) map.set(cp.id, cp);
        if (myMindmap) {
          for (const node of myMindmap.nodes) {
            map.set(node.id, mindmapNodeToGrammarPoint(node, myMindmap.groups));
          }
        }
        setPointsMap(map);
        setClusters(sum.clusters || []);
      })
      .finally(() => {
        if (!cancelled) setLoadingDb(false);
      });
    return () => {
      cancelled = true;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const handleAddCustomGrammar = (draft: GrammarPoint, alsoAddToPractice: boolean) => {
    const existingCustom = loadCustomGrammarPoints();
    const maxId = existingCustom.reduce((m, p) => Math.max(m, p.id), 10000);
    const saved: GrammarPoint = {
      ...draft,
      id: maxId + 1,
      hsk_level: "Additional",
      hsk_order: 8,
    };
    const nextCustom = [saved, ...existingCustom];
    try {
      window.localStorage.setItem(CUSTOM_GRAMMAR_STORAGE_KEY, JSON.stringify(nextCustom));
    } catch {
      // ignore
    }
    setPointsMap((prev) => new Map(prev).set(saved.id, saved));
    if (alsoAddToPractice) {
      onAddCard(saved.id);
    }
  };

  // Keep personal Mindmap nodes synced into pointsMap
  useEffect(() => {
    if (!myMindmap) return;
    setPointsMap((prev) => {
      const next = new Map(prev);
      for (const node of myMindmap.nodes) {
        next.set(node.id, mindmapNodeToGrammarPoint(node, myMindmap.groups));
      }
      return next;
    });
  }, [myMindmap]);

  // If user clicked "Practice" on a specific My Mindmap topic, start session with it immediately
  useEffect(() => {
    if (focusCardId === null || loadingDb) return;
    if (!hasAiKey) {
      onOpenSettings();
      onClearFocusCard?.();
      return;
    }
    if (pointsMap.has(focusCardId)) {
      setSessionReviewed(0);
      setSessionQueue([focusCardId]);
      onClearFocusCard?.();
    }
  }, [focusCardId, loadingDb, hasAiKey, pointsMap, onOpenSettings, onClearFocusCard]);

  const deckEntries = useMemo(() => {
    return Object.values(deckState.cards).sort((a, b) => {
      const aDue = new Date(a.fsrs.due).getTime();
      const bDue = new Date(b.fsrs.due).getTime();
      return aDue - bDue;
    });
  }, [deckState.cards]);

  const now = new Date();
  const allDueEntries = useMemo(
    () => deckEntries.filter((e) => isFsrsCardDue(e.fsrs, now)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deckEntries, sessionReviewed]
  );

  const studiedToday = useMemo(
    () => countReviewedToday(deckState, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deckState, sessionReviewed]
  );

  const remainingToday = Math.max(0, deckState.dailyLimit - studiedToday);
  const todayDueEntries = useMemo(
    () => allDueEntries.slice(0, remainingToday),
    [allDueEntries, remainingToday]
  );

  const newCount = useMemo(
    () => deckEntries.filter((e) => e.fsrs.state === "New").length,
    [deckEntries]
  );
  const learningCount = useMemo(
    () =>
      deckEntries.filter(
        (e) => e.fsrs.state === "Learning" || e.fsrs.state === "Relearning"
      ).length,
    [deckEntries]
  );
  const reviewCount = useMemo(
    () => deckEntries.filter((e) => e.fsrs.state === "Review").length,
    [deckEntries]
  );

  const currentGrammarId =
    sessionQueue && sessionQueue.length > 0 ? sessionQueue[0] : null;
  const currentPoint =
    currentGrammarId !== null ? pointsMap.get(currentGrammarId) || null : null;
  const currentEntry =
    currentGrammarId !== null ? deckState.cards[currentGrammarId] || null : null;

  const ratingOptions = useMemo(() => {
    if (!currentEntry) return [];
    return previewFsrsRatings(currentEntry.fsrs, new Date(), deckState.fsrsParams);
  }, [currentEntry, deckState.fsrsParams]);

  const loadPromptForPoint = useCallback(
    async (point: GrammarPoint) => {
      setPromptLoading(true);
      setPromptError("");
      setActivePrompt(null);
      setEvaluation(null);
      setEvalError("");
      setUserAnswer("");
      setFollowupTurns([]);
      setFollowupInput("");
      setFollowupError("");
      setPromptAdjustInput("");
      try {
        const prev = prevIntentionsRef.current[point.id] || [];
        const prompt = await generatePracticePromptApi(point, aiSettings, prev);
        prevIntentionsRef.current[point.id] = [...prev.slice(-4), prompt.intention];
        setActivePrompt(prompt);
        window.setTimeout(() => textareaRef.current?.focus(), 60);
      } catch (err) {
        setPromptError(
          err instanceof Error ? err.message : "Could not generate prompt."
        );
      } finally {
        setPromptLoading(false);
      }
    },
    [aiSettings]
  );

  useEffect(() => {
    if (!currentPoint || !hasAiKey) return;
    void loadPromptForPoint(currentPoint);
  }, [currentPoint?.id, hasAiKey, loadPromptForPoint]);

  const startSession = (practiceAhead = false) => {
    if (!hasAiKey) {
      onOpenSettings();
      return;
    }
    const source = practiceAhead
      ? deckEntries.slice(0, deckState.dailyLimit)
      : todayDueEntries;
    if (source.length === 0) return;
    setSessionReviewed(0);
    setSessionQueue(source.map((e) => e.grammarId));
  };

  const exitSession = () => {
    setSessionQueue(null);
    setActivePrompt(null);
    setEvaluation(null);
    setUserAnswer("");
    setPromptError("");
    setEvalError("");
    setFollowupTurns([]);
  };

  const handleAdjustPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    const instr = promptAdjustInput.trim();
    if (!instr || !currentPoint || promptAdjusting || promptLoading) return;
    setPromptAdjusting(true);
    setPromptError("");
    try {
      const prev = prevIntentionsRef.current[currentPoint.id] || [];
      const updated = await generatePracticePromptApi(
        currentPoint,
        aiSettings,
        prev,
        instr,
        activePrompt
      );
      setActivePrompt(updated);
      setPromptAdjustInput("");
    } catch (err) {
      setPromptError(
        err instanceof Error ? err.message : "Could not adjust question."
      );
    } finally {
      setPromptAdjusting(false);
    }
  };

  const handleSubmitAnswer = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!currentPoint || !activePrompt || !userAnswer.trim() || evaluating) return;
    setEvaluating(true);
    setEvalError("");
    try {
      const res = await evaluatePracticeAnswerApi(
        currentPoint,
        activePrompt,
        userAnswer.trim(),
        aiSettings
      );
      setEvaluation(res);
    } catch (err) {
      setEvalError(
        err instanceof Error ? err.message : "Could not evaluate your sentence."
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handleFollowupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = followupInput.trim();
    if (!q || !currentPoint || !activePrompt || !evaluation || followupBusy) return;
    setFollowupBusy(true);
    setFollowupError("");
    try {
      const history = followupTurns.flatMap((t) => [
        { role: "user", content: t.question },
        { role: "assistant", content: t.answer },
      ]);
      const reply = await practiceFollowupApi(
        currentPoint,
        activePrompt.intention,
        userAnswer,
        evaluation,
        history,
        q,
        aiSettings
      );
      setFollowupTurns((prev) => [
        ...prev,
        { question: q, answer: reply.answer, examples: reply.examples || [] },
      ]);
      setFollowupInput("");
    } catch (err) {
      setFollowupError(
        err instanceof Error ? err.message : "Could not send follow-up."
      );
    } finally {
      setFollowupBusy(false);
    }
  };

  const handleRate = (rating: FsrsRating) => {
    if (currentGrammarId === null || !sessionQueue) return;
    onRateCard(currentGrammarId, rating);
    setSessionReviewed((n) => n + 1);

    const remaining = sessionQueue.slice(1);
    if (rating === 1) {
      remaining.push(currentGrammarId);
    }
    setSessionQueue(remaining);
  };

  const handleSpeak = async (zh: string) => {
    if (!zh) return;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (playingText === zh) {
      setPlayingText(null);
      return;
    }
    setPlayingText(zh);
    try {
      const res = await regenerateAudio(zh, "sentence");
      const audio = new Audio(mediaUrl(res.filename));
      audioRef.current = audio;
      audio.onended = () => setPlayingText(null);
      audio.onerror = () => setPlayingText(null);
      await audio.play();
    } catch {
      setPlayingText(null);
    }
  };

  const handleOptimizeFsrs = () => {
    const res = optimizeFsrsWeights(deckState.reviewLog, deckState.fsrsParams.weights);
    if (res.improved) {
      onApplyOptimizedWeights(res.weights, deckState.reviewLog.length);
      setOptMessage(
        `Optimized on ${res.sampleCount} transitions · log-loss ${res.beforeLoss.toFixed(
          3
        )} → ${res.afterLoss.toFixed(3)}`
      );
    } else {
      setOptMessage(
        `Current parameters already fit your ${res.sampleCount} transitions well (log-loss ${res.beforeLoss.toFixed(
          3
        )}).`
      );
    }
  };

  const handleExportBackup = () => {
    const json = exportPracticeJson(deckState);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `kuai-vocab-practice-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setBackupNotice({ kind: "ok", text: "Exported FSRS progress backup." });
    window.setTimeout(() => setBackupNotice(null), 4000);
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const restored = parsePracticeBackup(text);
      onImportDeck(restored);
      setBackupNotice({
        kind: "ok",
        text: `Restored ${Object.keys(restored.cards).length} cards & FSRS schedules.`,
      });
    } catch (err) {
      setBackupNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Invalid backup file.",
      });
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  // ==================== ACTIVE REVIEW SESSION ====================
  if (sessionQueue !== null) {
    if (sessionQueue.length === 0) {
      return (
        <div className="practice-workspace">
          <div className="practice-complete-card">
            <CheckCircle2 size={42} strokeWidth={1.6} className="practice-complete-icon" />
            <h2>Session Complete</h2>
            <p>
              You completed <strong>{sessionReviewed}</strong>{" "}
              {sessionReviewed === 1 ? "review" : "reviews"} in{" "}
              <strong>{PRACTICE_DECK_NAME}</strong>. FSRS has scheduled each card for its
              optimal next review.
            </p>
            <button
              type="button"
              className="practice-hero-btn pressable"
              onClick={exitSession}
            >
              Back to Grammar Practice
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="practice-workspace">
        <div className="practice-session-bar">
          <button
            type="button"
            className="branch-back-btn pressable"
            onClick={exitSession}
          >
            <ArrowLeft size={15} />
            <span>Exit Session</span>
          </button>
          <div className="practice-session-meta">
            <span className="practice-mode-pill">
              <Sparkles size={12} />
              Express Yourself
            </span>
            <span className="practice-remaining">
              {sessionQueue.length} remaining
            </span>
          </div>
        </div>

        {currentPoint && currentEntry && (
          <motion.div
            key={`${currentPoint.id}-${sessionReviewed}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", bounce: 0, duration: 0.28 }}
            className="practice-card-stage"
          >
            {/* Prompt Card */}
            <section className="practice-prompt-card">
              <div className="practice-prompt-top">
                <div className="practice-prompt-tags">
                  <span className="hsk-level-pill">{currentPoint.hsk_level}</span>
                </div>

                <div className="practice-prompt-tools">
                  <button
                    type="button"
                    className="practice-tool-btn pressable"
                    onClick={() => setInspectPoint(currentPoint)}
                    title="Open the underlying grammar card"
                  >
                    <BookOpen size={13} />
                    <span>Inspect Card</span>
                  </button>
                  <button
                    type="button"
                    className="practice-tool-btn pressable"
                    onClick={() => void loadPromptForPoint(currentPoint)}
                    disabled={promptLoading}
                    title="Generate a fresh speaking task"
                  >
                    <RefreshCw size={13} className={promptLoading ? "spin" : ""} />
                    <span>Generate New Task</span>
                  </button>
                </div>
              </div>

              {promptLoading ? (
                <div className="practice-prompt-loading">
                  <Loader2 size={20} className="spin" />
                  <span>Generating fresh speaking scenario…</span>
                </div>
              ) : promptError ? (
                <div className="grammar-error-box">
                  {promptError}{" "}
                  <button
                    type="button"
                    className="practice-retry-link"
                    onClick={() => void loadPromptForPoint(currentPoint)}
                  >
                    Retry
                  </button>
                </div>
              ) : activePrompt ? (
                <>
                  <p className="practice-kicker">
                    Express these in Mandarin · Hover underlined words for hints
                  </p>
                  <h2 className="practice-intention">{activePrompt.intention}</h2>

                  {activePrompt.sentences && activePrompt.sentences.length > 0 ? (
                    <div className="practice-sentences-stack">
                      {activePrompt.sentences.map((sent, idx) => (
                        <div key={idx} className="practice-sentence-card">
                          <span className="practice-sentence-num">{idx + 1}</span>
                          <div className="practice-sentence-body">
                            <div className="practice-sentence-en">
                              <HoverVocabSentence
                                text={sent.en}
                                hints={sent.vocab_hints || []}
                              />
                            </div>
                            {sent.remark && (
                              <p className="practice-sentence-remark">
                                Note: {sent.remark}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : activePrompt.english_cues.length > 0 ? (
                    <div className="practice-cues">
                      <span className="practice-cues-label">
                        Try expressing these in Chinese (or add your own):
                      </span>
                      <ul className="practice-cues-list">
                        {activePrompt.english_cues.map((cue, idx) => (
                          <li key={idx}>{cue}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {/* Prompt the posed question itself */}
                  <form
                    onSubmit={handleAdjustPrompt}
                    className="ai-prompt-card"
                    style={{ marginTop: "0.85rem" }}
                  >
                    <div className="ai-prompt-form">
                      <Wand2 size={14} className="ai-prompt-icon" />
                      <input
                        type="text"
                        className="ai-prompt-input"
                        value={promptAdjustInput}
                        onChange={(e) => setPromptAdjustInput(e.target.value)}
                        placeholder="Prompt this question (e.g. simpler vocab, work context, add a negative sentence)…"
                        disabled={promptAdjusting}
                      />
                      <button
                        type="submit"
                        className="ai-prompt-send pressable"
                        disabled={!promptAdjustInput.trim() || promptAdjusting}
                        aria-label="Adjust posed question"
                      >
                        {promptAdjusting ? (
                          <Loader2 size={13} className="spin" />
                        ) : (
                          <Send size={13} />
                        )}
                      </button>
                    </div>
                  </form>
                </>
              ) : null}
            </section>

            {/* User Input Form */}
            {activePrompt && (
              <form onSubmit={handleSubmitAnswer} className="practice-answer-card">
                <label className="practice-answer-label" htmlFor="practice-answer-input">
                  Your Chinese sentence(s)
                </label>
                <textarea
                  ref={textareaRef}
                  id="practice-answer-input"
                  className="practice-textarea"
                  rows={4}
                  value={userAnswer}
                  onChange={(e) => setUserAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmitAnswer();
                    }
                  }}
                  placeholder="Write your Chinese sentence(s) here (e.g. 1. ... 2. ... — and feel free to add your own sentences too). ⌘/Ctrl + Enter to submit"
                  disabled={evaluating}
                />
                {evalError && <p className="ai-prompt-status err">{evalError}</p>}
                <div className="practice-answer-actions">
                  <span className="practice-shortcut-hint">
                    Evaluated for grammar &amp; naturalness
                  </span>
                  <button
                    type="submit"
                    className="primary-btn pressable"
                    disabled={!userAnswer.trim() || evaluating}
                  >
                    {evaluating ? (
                      <>
                        <Loader2 size={15} className="spin" />
                        <span>Evaluating…</span>
                      </>
                    ) : (
                      <>
                        <Send size={14} />
                        <span>{evaluation ? "Re-evaluate" : "Check Sentence"}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* AI Evaluation, Follow-up Chat, Extra Examples & FSRS Rating */}
            <AnimatePresence>
              {evaluation && (
                <motion.section
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.3 }}
                  className="practice-eval-card"
                >
                  <div className="practice-eval-head">
                    <span
                      className={`verdict-pill ${VERDICT_META[evaluation.verdict].cls}`}
                    >
                      {VERDICT_META[evaluation.verdict].label}
                    </span>
                    <span className="practice-eval-target">
                      Target: <strong>{currentPoint.pattern}</strong> ({currentPoint.short_title})
                    </span>
                  </div>

                  <FormattedText
                    text={evaluation.feedback}
                    className="practice-eval-feedback"
                  />

                  {evaluation.corrected_sentences &&
                  evaluation.corrected_sentences.length > 0 ? (
                    <div className="practice-corrected-list">
                      <span className="practice-corrected-label">
                        Natural Chinese Version
                      </span>
                      {evaluation.corrected_sentences.map((item, idx) => (
                        <div key={idx} className="grammar-example-item">
                          <div className="grammar-example-top">
                            <span className="grammar-example-zh">{item.zh}</span>
                            <button
                              type="button"
                              className={`grammar-tts-btn pressable${
                                playingText === item.zh ? " playing" : ""
                              }`}
                              onClick={() => void handleSpeak(item.zh)}
                              aria-label="Play pronunciation"
                              title="Play Mandarin pronunciation"
                            >
                              <Volume2 size={14} />
                            </button>
                          </div>
                          {item.pinyin && (
                            <div className="grammar-example-py">{item.pinyin}</div>
                          )}
                          {item.en && (
                            <div className="grammar-example-en">{item.en}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : evaluation.corrected_zh ? (
                    <div className="practice-corrected-box">
                      <div className="practice-corrected-top">
                        <span className="practice-corrected-label">
                          Natural Chinese Version
                        </span>
                        <button
                          type="button"
                          className={`grammar-tts-btn pressable${
                            playingText === evaluation.corrected_zh ? " playing" : ""
                          }`}
                          onClick={() => void handleSpeak(evaluation.corrected_zh)}
                          aria-label="Play pronunciation"
                          title="Play Mandarin pronunciation"
                        >
                          <Volume2 size={14} />
                        </button>
                      </div>
                      <div className="practice-corrected-zh">{evaluation.corrected_zh}</div>
                      {evaluation.corrected_pinyin && (
                        <div className="grammar-example-py">
                          {evaluation.corrected_pinyin}
                        </div>
                      )}
                      {evaluation.corrected_en && (
                        <div className="grammar-example-en">
                          {evaluation.corrected_en}
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Interactive Follow-up AI Chat */}
                  <div className="practice-followup-section">
                    {followupTurns.length > 0 && (
                      <div className="practice-followup-thread">
                        {followupTurns.map((turn, idx) => (
                          <div key={idx} className="practice-followup-turn">
                            <div className="followup-q">{turn.question}</div>
                            <div className="followup-a">
                              <FormattedText text={turn.answer} />
                              {turn.examples.length > 0 && (
                                <div className="followup-examples">
                                  {turn.examples.map((ex, j) => (
                                    <div key={j} className="followup-ex-row">
                                      <div>
                                        <div className="followup-ex-zh">{ex.zh}</div>
                                        <div className="grammar-example-py">{ex.pinyin}</div>
                                        <div className="grammar-example-en">{ex.en}</div>
                                      </div>
                                      <button
                                        type="button"
                                        className={`grammar-tts-btn pressable${
                                          playingText === ex.zh ? " playing" : ""
                                        }`}
                                        onClick={() => void handleSpeak(ex.zh)}
                                        aria-label="Play pronunciation"
                                      >
                                        <Volume2 size={13} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <form onSubmit={handleFollowupSubmit} className="ai-prompt-card">
                      <div className="ai-prompt-form">
                        <MessageCircle size={14} className="ai-prompt-icon" />
                        <input
                          type="text"
                          className="ai-prompt-input"
                          value={followupInput}
                          onChange={(e) => setFollowupInput(e.target.value)}
                          placeholder="Ask a follow-up question about this grammar or your sentence…"
                          disabled={followupBusy}
                        />
                        <button
                          type="submit"
                          className="ai-prompt-send pressable"
                          disabled={!followupInput.trim() || followupBusy}
                          aria-label="Ask follow-up question"
                        >
                          {followupBusy ? (
                            <Loader2 size={13} className="spin" />
                          ) : (
                            <Send size={13} />
                          )}
                        </button>
                      </div>
                      {followupError && (
                        <p className="ai-prompt-status err">{followupError}</p>
                      )}
                    </form>
                  </div>
                </motion.section>
              )}
            </AnimatePresence>

            {/* Anki FSRS 4-Button Rating Bar — always available so user can rate before or after typing */}
            <section className="practice-rate-card">
              <div className="fsrs-rating-section" style={{ marginTop: 0, paddingTop: 0, borderTop: "none" }}>
                <p className="fsrs-rating-prompt">
                  How well could you express this? (FSRS Schedule)
                </p>
                <div className="fsrs-rating-grid">
                  {ratingOptions.map((opt) => {
                    const isSuggested =
                      Boolean(evaluation) && opt.rating === evaluation?.suggested_rating;
                    return (
                      <button
                        key={opt.rating}
                        type="button"
                        className={`fsrs-rate-btn rate-${opt.rating} pressable${
                          isSuggested ? " suggested" : ""
                        }`}
                        onClick={() => handleRate(opt.rating)}
                        disabled={evaluating}
                      >
                        <span className="fsrs-rate-interval">
                          {opt.intervalLabel}
                        </span>
                        <span className="fsrs-rate-label">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </motion.div>
        )}

        {/* Inspect Underlying Grammar Card Modal */}
        <AnimatePresence>
          {inspectPoint && (
            <GrammarDetailSheet
              point={inspectPoint}
              starred={false}
              practiceEntry={deckState.cards[inspectPoint.id] || null}
              aiSettings={aiSettings}
              onUpdatePoint={(u) => {
                setPointsMap((prev) => new Map(prev).set(u.id, u));
                if (inspectPoint && u.id === inspectPoint.id) setInspectPoint(u);
              }}
              onToggleStar={() => {}}
              onOpenRelatedCard={(id) => {
                const found = pointsMap.get(id);
                if (found) setInspectPoint(found);
              }}
              onClose={() => setInspectPoint(null)}
            />
          )}
        </AnimatePresence>

        {/* Add Grammar to Practice Modal directly from Practice Session */}
        <AnimatePresence>
          {addModalOpen && clusters.length > 0 && (
            <AddGrammarModal
              mode="practice"
              clusters={clusters}
              customPoints={loadCustomGrammarPoints()}
              practiceIds={new Set(Object.keys(deckState.cards).map(Number))}
              aiSettings={aiSettings}
              onSave={handleAddCustomGrammar}
              onAddExistingToPractice={onAddCard}
              onOpenExisting={(id) => {
                const found = pointsMap.get(id);
                if (found) setInspectPoint(found);
              }}
              onClose={() => setAddModalOpen(false)}
            />
          )}
        </AnimatePresence>
      </div>
    );
  }

  // ==================== DECK OVERVIEW ====================
  return (
    <div className="practice-workspace">
      <div className="grammar-hero">
        <div>
          <h1 className="hero-title">Practice Mode</h1>
          <p className="hero-subtitle">
            Active speaking practice powered by Anki&apos;s FSRS scheduler — recall grammar
            structures from real communicative intent, evaluated by AI.
          </p>
        </div>

        <div className="practice-backup-actions">
          <button
            type="button"
            className="practice-tool-btn pressable"
            onClick={handleExportBackup}
            disabled={deckEntries.length === 0}
            title="Download your FSRS progress as a JSON backup"
          >
            <Download size={14} />
            <span>Backup</span>
          </button>
          <button
            type="button"
            className="practice-tool-btn pressable"
            onClick={() => importInputRef.current?.click()}
            title="Restore FSRS progress from a JSON backup"
          >
            <Upload size={14} />
            <span>Restore</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={handleImportBackup}
          />
        </div>
      </div>

      {backupNotice && (
        <div className={`ai-notice${backupNotice.kind === "err" ? " error" : ""}`}>
          <span>{backupNotice.text}</span>
          <button
            type="button"
            className="ai-notice-close"
            onClick={() => setBackupNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      {!hasAiKey && (
        <div className="practice-key-banner">
          <div className="practice-key-banner-left">
            <KeyRound size={17} />
            <div>
              <strong>AI API key required for Practice Mode</strong>
              <p>
                Add a DeepSeek, OpenAI, Gemini, or custom API key in Settings to generate
                fresh scenarios and evaluate your sentences.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="deck-save-btn pressable"
            onClick={onOpenSettings}
          >
            Open Settings
          </button>
        </div>
      )}

      {/* Main Deck Card: Grammar Practice */}
      <section className="practice-deck-card">
        <div className="practice-deck-header">
          <div>
            <span className="practice-mode-pill">
              <Flame size={12} />
              FSRS Deck · Express Yourself
            </span>
            <h2 className="practice-deck-title">{PRACTICE_DECK_NAME}</h2>
          </div>

          <div className="practice-deck-controls">
            <div className="practice-daily-limit">
              <label htmlFor="daily-limit-input" className="practice-limit-label">
                Daily goal
              </label>
              <input
                id="daily-limit-input"
                type="number"
                min={1}
                max={200}
                className="practice-count-input"
                value={deckState.dailyLimit}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 1) onSetDailyLimit(v);
                }}
              />
              <span className="practice-limit-unit">/ day</span>
            </div>

            <button
              type="button"
              className={`practice-tool-btn pressable${deckInspectorOpen ? " active" : ""}`}
              onClick={() => {
                setConfirmResetAll(false);
                setDeckInspectorOpen(true);
              }}
              disabled={deckEntries.length === 0}
              title="Inspect, reset, or remove cards in your practice deck"
            >
              <BookOpen size={13} />
              <span>Cards ({deckEntries.length})</span>
            </button>

            <button
              type="button"
              className={`practice-tool-btn pressable${fsrsOpen ? " active" : ""}`}
              onClick={() => setFsrsOpen((v) => !v)}
              title="Target retention & FSRS parameter optimization"
            >
              <SlidersHorizontal size={13} />
              <span>FSRS {Math.round(deckState.fsrsParams.requestRetention * 100)}%</span>
            </button>
          </div>
        </div>

        <AnimatePresence>
          {fsrsOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="fsrs-options-panel"
            >
              <div className="fsrs-opt-row">
                <div className="fsrs-opt-info">
                  <strong>
                    Target Retention:{" "}
                    {Math.round(deckState.fsrsParams.requestRetention * 100)}%
                  </strong>
                  <span>Higher = shorter intervals &amp; stronger recall (default 90%).</span>
                </div>
                <input
                  type="range"
                  min={80}
                  max={95}
                  step={1}
                  className="fsrs-slider"
                  value={Math.round(deckState.fsrsParams.requestRetention * 100)}
                  onChange={(e) => onSetRetention(Number(e.target.value) / 100)}
                  aria-label="Target retention percentage"
                />
              </div>

              <div className="fsrs-opt-row">
                <div className="fsrs-opt-info">
                  <strong>
                    Personal FSRS Weights{" "}
                    {deckState.fsrsParams.optimizedAt ? "(Optimized)" : "(Anki Default)"}
                  </strong>
                  <span>
                    {deckState.reviewLog.length < MIN_OPTIMIZE_REVIEWS
                      ? `${deckState.reviewLog.length} / ${MIN_OPTIMIZE_REVIEWS} reviews logged before personal optimization unlocks.`
                      : `${deckState.reviewLog.length} reviews logged — ready to fit to your forgetting curve.`}
                  </span>
                </div>
                <div className="fsrs-opt-actions">
                  <button
                    type="button"
                    className="practice-tool-btn active pressable"
                    onClick={handleOptimizeFsrs}
                    disabled={deckState.reviewLog.length < MIN_OPTIMIZE_REVIEWS}
                  >
                    <Sparkles size={13} />
                    <span>Optimize</span>
                  </button>
                  {deckState.fsrsParams.optimizedAt && (
                    <button
                      type="button"
                      className="practice-tool-btn pressable"
                      onClick={() => {
                        onResetFsrsWeights();
                        setOptMessage("Reset to Anki default FSRS-5 weights.");
                      }}
                      title="Reset to Anki default weights"
                    >
                      <RotateCcw size={13} />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              {optMessage && <p className="fsrs-opt-status">{optMessage}</p>}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Prominent Primary Practice CTA */}
        {todayDueEntries.length > 0 ? (
          <button
            type="button"
            className="practice-hero-btn pressable"
            onClick={() => startSession(false)}
            disabled={loadingDb}
          >
            <Play size={18} fill="currentColor" />
            <span>Practice {todayDueEntries.length} Due</span>
          </button>
        ) : deckEntries.length > 0 ? (
          <div className="practice-caught-up-row">
            <span className="practice-caught-up-text">
              {allDueEntries.length > 0
                ? `Daily goal reached (${studiedToday}/${deckState.dailyLimit} studied today).`
                : "All caught up for now!"}
            </span>
            <button
              type="button"
              className="practice-tool-btn active pressable"
              onClick={() => startSession(true)}
              disabled={loadingDb}
            >
              <Play size={14} />
              <span>Practice Ahead</span>
            </button>
          </div>
        ) : null}

        <div className="practice-stats-row">
          <div className="practice-stat">
            <span className="practice-stat-val accent">{todayDueEntries.length}</span>
            <span className="practice-stat-lbl">Due Today</span>
          </div>
          <div className="practice-stat">
            <span className="practice-stat-val">
              {studiedToday}/{deckState.dailyLimit}
            </span>
            <span className="practice-stat-lbl">Today&apos;s Goal</span>
          </div>
          <div className="practice-stat">
            <span className="practice-stat-val">{newCount}</span>
            <span className="practice-stat-lbl">Scheduled</span>
          </div>
          <div className="practice-stat">
            <span className="practice-stat-val">{learningCount + reviewCount}</span>
            <span className="practice-stat-lbl">Active</span>
          </div>
          <button
            type="button"
            className="practice-stat practice-stat-btn pressable"
            onClick={() => {
              if (deckEntries.length > 0) {
                setConfirmResetAll(false);
                setDeckInspectorOpen(true);
              }
            }}
            disabled={deckEntries.length === 0}
            title="Inspect cards in practice"
          >
            <span className="practice-stat-val">{deckEntries.length}</span>
            <span className="practice-stat-lbl">Total Cards</span>
          </button>
        </div>
      </section>

      <AnimatePresence>
        {deckInspectorOpen && deckEntries.length > 0 && (() => {
          const now = new Date();
          const q = deckSearch.trim().toLowerCase();
          const filteredCards = deckEntries
            .map((entry) => {
              const point = pointsMap.get(entry.grammarId) || null;
              const due = isFsrsCardDue(entry.fsrs, now);
              const state = entry.fsrs.state;
              return { entry, point, due, state };
            })
            .filter(({ entry, point, due, state }) => {
              if (deckFilter === "due" && !due) return false;
              if (deckFilter === "new" && state !== "New") return false;
              if (deckFilter === "active" && state === "New") return false;
              if (!q) return true;
              if (!point) return String(entry.grammarId).includes(q);
              return (
                point.pattern.toLowerCase().includes(q) ||
                point.short_title.toLowerCase().includes(q) ||
                point.hsk_level.toLowerCase().includes(q) ||
                (point.subcategory || "").toLowerCase().includes(q)
              );
            })
            .sort((a, b) => {
              if (a.due !== b.due) return a.due ? -1 : 1;
              return (
                new Date(a.entry.fsrs.due).getTime() -
                new Date(b.entry.fsrs.due).getTime()
              );
            });

          const formatDueLabel = (dueIso: string, state: string, isDue: boolean) => {
            if (state === "New") return "New";
            if (isDue) return "Due now";
            const diffMs = new Date(dueIso).getTime() - now.getTime();
            const diffHours = Math.max(1, Math.round(diffMs / (1000 * 60 * 60)));
            if (diffHours < 24) return `In ${diffHours}h`;
            const diffDays = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));
            return `In ${diffDays}d`;
          };

          return (
            <motion.div
              className="geo-browse-backdrop practice-deck-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => {
                setConfirmResetAll(false);
                setDeckInspectorOpen(false);
              }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="Cards in Practice"
                className="geo-browse-modal practice-deck-modal"
                initial={{ opacity: 0, scale: 0.96, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="practice-deck-list-head">
                  <div>
                    <h3 className="practice-deck-list-title">
                      Cards in Practice ({deckEntries.length})
                    </h3>
                    <p className="practice-deck-list-sub">
                      Click any card to inspect it, reset its FSRS progress, or remove it from practice.
                    </p>
                  </div>
                  <div className="practice-deck-list-head-actions">
                    {confirmResetAll ? (
                      <>
                        <button
                          type="button"
                          className="practice-tool-btn is-danger pressable"
                          onClick={() => {
                            onResetAllProgress();
                            setConfirmResetAll(false);
                            setBackupNotice({
                              kind: "ok",
                              text: `Reset progress for all ${deckEntries.length} cards.`,
                            });
                          }}
                        >
                          <RotateCcw size={13} />
                          <span>Confirm Reset All</span>
                        </button>
                        <button
                          type="button"
                          className="practice-tool-btn pressable"
                          onClick={() => setConfirmResetAll(false)}
                        >
                          <span>Cancel</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="practice-tool-btn pressable"
                        onClick={() => setConfirmResetAll(true)}
                        title="Reset FSRS progress for every card in this deck"
                      >
                        <RotateCcw size={13} />
                        <span>Reset All Progress</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn pressable"
                      onClick={() => {
                        setConfirmResetAll(false);
                        setDeckInspectorOpen(false);
                      }}
                      aria-label="Close"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                <div className="practice-deck-toolbar">
                  <div className="practice-deck-search">
                    <Search size={14} className="practice-deck-search-icon" />
                    <input
                      type="text"
                      value={deckSearch}
                      onChange={(e) => setDeckSearch(e.target.value)}
                      placeholder="Filter by pattern, title, or HSK level…"
                    />
                  </div>
                  <div className="practice-deck-filters" role="tablist" aria-label="Filter deck cards">
                    {(
                      [
                        { id: "all", label: `All (${deckEntries.length})` },
                        { id: "due", label: `Due (${allDueEntries.length})` },
                        { id: "new", label: `New (${newCount})` },
                        { id: "active", label: `Active (${learningCount + reviewCount})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={deckFilter === tab.id}
                        className={`practice-filter-pill pressable${
                          deckFilter === tab.id ? " active" : ""
                        }`}
                        onClick={() => setDeckFilter(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredCards.length === 0 ? (
                  <div className="practice-deck-empty-filter">
                    No cards match your current filter.
                  </div>
                ) : (
                  <div className="practice-card-list">
                    {filteredCards.map(({ entry, point, due, state }) => {
                      const dueLabel = formatDueLabel(entry.fsrs.due, state, due);
                      const isJustReset = recentlyResetId === entry.grammarId;
                      const canReset =
                        entry.fsrs.state !== "New" ||
                        entry.fsrs.reps > 0 ||
                        entry.fsrs.lapses > 0;

                      return (
                        <div key={entry.grammarId} className="practice-card-item">
                          <button
                            type="button"
                            className="practice-card-main"
                            onClick={() => {
                              if (point) setInspectPoint(point);
                            }}
                            disabled={!point}
                            title={point ? "Inspect grammar card" : "Card details unavailable"}
                          >
                            <div className="practice-card-top">
                              <span className="practice-card-pattern">
                                {point ? point.pattern : `Card #${entry.grammarId}`}
                              </span>
                              {point && (
                                <span className="practice-card-level">
                                  {point.hsk_level}
                                </span>
                              )}
                              <span
                                className={`practice-card-status${
                                  state === "New"
                                    ? " is-new"
                                    : due
                                    ? " is-due"
                                    : " is-scheduled"
                                }`}
                              >
                                {dueLabel}
                              </span>
                            </div>
                            <div className="practice-card-meta">
                              <span className="practice-card-title">
                                {point ? point.short_title : "Custom / deleted grammar point"}
                              </span>
                              <span className="practice-card-reps">
                                {entry.fsrs.reps} {entry.fsrs.reps === 1 ? "rep" : "reps"}
                                {entry.fsrs.lapses > 0
                                  ? ` · ${entry.fsrs.lapses} ${
                                      entry.fsrs.lapses === 1 ? "lapse" : "lapses"
                                    }`
                                  : ""}
                              </span>
                            </div>
                          </button>

                          <div className="practice-card-actions">
                            {point && (
                              <button
                                type="button"
                                className="practice-card-icon-btn pressable"
                                onClick={() => setInspectPoint(point)}
                                title="Inspect card details"
                                aria-label={`Inspect ${point.pattern}`}
                              >
                                <BookOpen size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              className={`practice-card-icon-btn pressable${
                                isJustReset ? " is-ok" : ""
                              }`}
                              disabled={!canReset}
                              onClick={() => {
                                onResetCard(entry.grammarId);
                                setRecentlyResetId(entry.grammarId);
                                window.setTimeout(() => {
                                  setRecentlyResetId((cur) =>
                                    cur === entry.grammarId ? null : cur
                                  );
                                }, 1200);
                              }}
                              title={
                                canReset
                                  ? "Reset card progress back to New"
                                  : "Card is already at New"
                              }
                              aria-label={`Reset progress for ${point?.pattern || entry.grammarId}`}
                            >
                              <RotateCcw size={14} />
                            </button>
                            <button
                              type="button"
                              className="practice-card-icon-btn is-danger pressable"
                              onClick={() => onRemoveCard(entry.grammarId)}
                              title="Remove card from Practice Mode"
                              aria-label={`Remove ${point?.pattern || entry.grammarId} from practice`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {deckEntries.length === 0 && (
        <div className="empty-state">
          <Sparkles size={26} strokeWidth={1.6} style={{ opacity: 0.45 }} />
          <p className="empty-state-title">No grammar points in practice yet</p>
          <p className="empty-state-desc">
            Open <strong>HSK Grammar</strong> from the sidebar and click{" "}
            <strong>+ Practice</strong> on any grammar card you want to train.
          </p>
        </div>
      )}

      <AnimatePresence>
        {addModalOpen && clusters.length > 0 && (
          <AddGrammarModal
            mode="practice"
            clusters={clusters}
            customPoints={loadCustomGrammarPoints()}
            practiceIds={new Set(Object.keys(deckState.cards).map(Number))}
            aiSettings={aiSettings}
            onSave={handleAddCustomGrammar}
            onAddExistingToPractice={onAddCard}
            onOpenExisting={(id) => {
              const found = pointsMap.get(id);
              if (found) setInspectPoint(found);
            }}
            onClose={() => setAddModalOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {inspectPoint && (
          <GrammarDetailSheet
            point={inspectPoint}
            starred={false}
            practiceEntry={deckState.cards[inspectPoint.id] || null}
            aiSettings={aiSettings}
            onUpdatePoint={(u) => {
              setPointsMap((prev) => new Map(prev).set(u.id, u));
              setInspectPoint(u);
            }}
            onToggleStar={() => {}}
            onTogglePractice={(id) => {
              if (deckState.cards[id]) onRemoveCard(id);
              else onAddCard(id);
            }}
            onClose={() => setInspectPoint(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
