import {
  AlertCircle,
  BookOpen,
  Check,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Search,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  discoverMindmapTopicApi,
  synthesizeMindmapNodeApi,
  type MindmapSuggestedCard,
  type MindmapSynthesizeResponse,
} from "../api";
import type { MyMindmapNode } from "../mindmapStore";
import type { AiSettings, GrammarPoint } from "../types";
import { FormattedText } from "./FormattedText";

interface MindmapDiscoverModalProps {
  existingNodes: MyMindmapNode[];
  customPoints: GrammarPoint[];
  aiSettings: AiSettings;
  onInspectHskCard: (id: number) => void;
  onCreateNode: (
    synthesized: MindmapSynthesizeResponse,
    alsoAddToPractice: boolean
  ) => Promise<void>;
  onOpenSettings: () => void;
  onClose: () => void;
}

const STARTER_IDEAS = [
  'Why does "我饭还没吃呢" put 饭 before 还没吃?',
  'Analyze: "要不是你提醒我，我差点忘了"',
  "Conditional sentences (if / only if / even if)",
  "How do I soften a refusal politely?",
];

interface DiscoverTurn {
  role: "user" | "assistant";
  content: string;
}

export function MindmapDiscoverModal({
  existingNodes,
  customPoints,
  aiSettings,
  onInspectHskCard,
  onCreateNode,
  onOpenSettings,
  onClose,
}: MindmapDiscoverModalProps) {
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<DiscoverTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [hasSearchedOrProposed, setHasSearchedOrProposed] = useState(false);
  const [error, setError] = useState("");

  const [noMatch, setNoMatch] = useState(false);
  const [suggestedCards, setSuggestedCards] = useState<MindmapSuggestedCard[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [topicTitle, setTopicTitle] = useState("");
  const [topicIntent, setTopicIntent] = useState("");
  const [synthesizing, setSynthesizing] = useState(false);

  const threadEndRef = useRef<HTMLDivElement>(null);

  const hasAiKey = aiSettings.apiKey.trim().length > 0;
  const hasConversation = turns.length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns.length, busy]);

  const sendDiscovery = async (text: string, forceSearch = false) => {
    const msg = text.trim();
    if ((!msg && !forceSearch) || !hasAiKey || busy) return;
    setBusy(true);
    setSearchingCatalog(forceSearch);
    setError("");
    const nextHistory = [...turns];
    const matchedPayload = suggestedCards.map((c) => ({
      ...c,
      selected: selectedIds.has(c.id),
    }));
    if (msg) {
      setTurns((prev) => [...prev, { role: "user", content: msg }]);
      setInput("");
    }
    try {
      const res = await discoverMindmapTopicApi(
        msg,
        nextHistory,
        existingNodes.map((n) => ({ id: n.id, title: n.title, intent: n.intent })),
        aiSettings,
        customPoints,
        matchedPayload,
        forceSearch
      );
      if (res.reply) {
        setTurns((prev) => [...prev, { role: "assistant", content: res.reply }]);
      }

      const act = res.action ?? (res.searched ? "search" : "chat");
      if (act === "search" || res.searched) {
        setHasSearchedOrProposed(true);
        setNoMatch(res.no_hsk_match);

        // Accumulate cards discovered across turns without losing earlier matches,
        // while letting the latest AI holistic diagnosis determine which ones are pre-selected
        const latestIds = new Set(res.suggested_cards.map((c) => c.id));
        setSuggestedCards((prev) => {
          const merged = new Map<number, MindmapSuggestedCard>();
          for (const c of res.suggested_cards) merged.set(c.id, c);
          for (const old of prev) {
            if (!merged.has(old.id)) merged.set(old.id, old);
          }
          return Array.from(merged.values());
        });
        setSelectedIds(latestIds);

        if (res.suggested_topic.title) setTopicTitle(res.suggested_topic.title);
        if (res.suggested_topic.intent) setTopicIntent(res.suggested_topic.intent);
      } else if (act === "propose" || res.ready_to_create) {
        setHasSearchedOrProposed(true);
        if (suggestedCards.length === 0) {
          setNoMatch(res.no_hsk_match);
        }
        if (res.suggested_topic.title) setTopicTitle(res.suggested_topic.title);
        if (res.suggested_topic.intent) setTopicIntent(res.suggested_topic.intent);
      }
      // For act === "chat", leave matched cards & proposal state untouched
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach AI tutor.");
      // Revert optimistic user turn on failure so they can retry cleanly
      if (msg) {
        setTurns(nextHistory);
        setInput(msg);
      }
    } finally {
      setBusy(false);
      setSearchingCatalog(false);
    }
  };

  const toggleCardId = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAccept = async (alsoPractice: boolean) => {
    const cleanTitle = topicTitle.trim();
    if (!cleanTitle || synthesizing) return;
    setSynthesizing(true);
    setError("");
    try {
      const convoSummary = turns
        .map((t) => `${t.role === "user" ? "Learner" : "Guide"}: ${t.content}`)
        .join("\n");
      const synth = await synthesizeMindmapNodeApi(
        cleanTitle,
        topicIntent.trim(),
        Array.from(selectedIds),
        convoSummary,
        aiSettings,
        customPoints
      );
      await onCreateNode(synth, alsoPractice);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not synthesize topic.");
    } finally {
      setSynthesizing(false);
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
        aria-label="What do you want to learn?"
        className="grammar-modal-window discover-modal-window"
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grammar-modal-header">
          <div className="settings-title-row">
            <Sparkles size={17} strokeWidth={2.1} style={{ color: "var(--accent)" }} />
            <h2>What do you want to learn?</h2>
          </div>
          <button
            type="button"
            className="icon-btn pressable"
            onClick={onClose}
            aria-label="Close discovery"
          >
            <X size={18} />
          </button>
        </div>

        <div className="grammar-modal-body discover-body">
          {!hasAiKey ? (
            <div className="practice-key-banner">
              <div className="practice-key-banner-left">
                <KeyRound size={17} />
                <div>
                  <strong>AI API key required</strong>
                  <p>
                    Add a DeepSeek, OpenAI, Gemini, or custom API key in AI Settings to
                    discover matching HSK grammar and grow your Mindmap.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="deck-save-btn pressable"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
              >
                Open Settings
              </button>
            </div>
          ) : (
            <>
              {!hasConversation ? (
                <div className="discover-welcome">
                  <p className="guide-lead">
                    Start with a <strong>sentence that trips you up</strong>, something you
                    want to express, or even just an open thought. We’ll talk it through
                    first and search HSK cards only once the concept is clear.
                  </p>
                  <div className="discover-starters">
                    {STARTER_IDEAS.map((idea) => (
                      <button
                        key={idea}
                        type="button"
                        className="sample-chip pressable"
                        onClick={() => void sendDiscovery(idea)}
                        disabled={busy}
                      >
                        {idea}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="discover-thread">
                  {turns.map((t, idx) => (
                    <div
                      key={idx}
                      className={t.role === "user" ? "followup-q" : "followup-a"}
                    >
                      {t.role === "user" ? t.content : <FormattedText text={t.content} />}
                    </div>
                  ))}
                  {busy && (
                    <div className="discover-loading-pill">
                      <Loader2 size={14} className="spin" />
                      <span>
                        {searchingCatalog ? "Searching HSK grammar cards…" : "Thinking…"}
                      </span>
                    </div>
                  )}
                  <div ref={threadEndRef} />
                </div>
              )}

              {/* Matched HSK Cards & Topic Proposal — only revealed once searched or proposed */}
              {hasSearchedOrProposed && !busy && (
                <>
                  {noMatch ? (
                    <div className="discover-nomatch-note">
                      <AlertCircle size={15} />
                      <span>
                        No direct HSK reference card matched — you can still create this as
                        a custom topic in your Mindmap below!
                      </span>
                    </div>
                  ) : suggestedCards.length > 0 ? (
                    <div className="discover-cards-section">
                      <div className="discover-section-label">
                        <Link2 size={13} />
                        <span>
                          Linked HSK Reference Cards ({selectedIds.size} of{" "}
                          {suggestedCards.length} selected)
                        </span>
                      </div>
                      <div className="discover-cards-list">
                        {suggestedCards.map((c) => {
                          const checked = selectedIds.has(c.id);
                          return (
                            <div
                              key={c.id}
                              className={`discover-card-pick${checked ? " selected" : ""}`}
                            >
                              <button
                                type="button"
                                className="discover-card-check pressable"
                                onClick={() => toggleCardId(c.id)}
                                aria-pressed={checked}
                              >
                                <span
                                  className={`discover-checkbox${checked ? " checked" : ""}`}
                                >
                                  {checked && <Check size={11} strokeWidth={3} />}
                                </span>
                                <div className="discover-card-info">
                                  <div className="discover-card-head">
                                    <span className="hsk-level-pill small">
                                      {c.hsk_level}
                                    </span>
                                    <strong>{c.pattern}</strong>
                                    <span className="discover-card-title">
                                      {c.short_title}
                                    </span>
                                  </div>
                                  {c.why && <p className="discover-card-why">{c.why}</p>}
                                </div>
                              </button>
                              <button
                                type="button"
                                className="icon-btn pressable"
                                onClick={() => onInspectHskCard(c.id)}
                                title="Preview full HSK card"
                                aria-label={`Preview ${c.short_title}`}
                              >
                                <BookOpen size={15} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Editable Topic Proposal */}
                  <div className="discover-proposal-box">
                    <span className="discover-section-label">
                      Your Mindmap Topic (editable)
                    </span>
                    <div className="discover-proposal-fields">
                      <input
                        type="text"
                        className="field-input-sm"
                        value={topicTitle}
                        onChange={(e) => setTopicTitle(e.target.value)}
                        placeholder="Topic title (e.g. Expressing Conditions)"
                        aria-label="Topic title"
                      />
                      <input
                        type="text"
                        className="field-input-sm"
                        value={topicIntent}
                        onChange={(e) => setTopicIntent(e.target.value)}
                        placeholder="What this helps you express…"
                        aria-label="Topic intent"
                      />
                    </div>
                  </div>
                </>
              )}

              {error && <p className="ai-prompt-status err">{error}</p>}

              {/* Interactive Chat / Refinement Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendDiscovery(input);
                }}
                className="ai-prompt-card"
              >
                <div className="ai-prompt-form">
                  <Sparkles size={14} className="ai-prompt-icon" />
                  <input
                    type="text"
                    className="ai-prompt-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      hasConversation
                        ? "Reply to the linguist…"
                        : "What do you want to understand or express?"
                    }
                    disabled={busy || synthesizing}
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="ai-prompt-send pressable"
                    disabled={!input.trim() || busy || synthesizing}
                    aria-label="Send message"
                  >
                    {busy ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>

        {/* Footer — progressive disclosure: subtle search action while chatting, full add controls once defined */}
        {hasConversation && hasAiKey && (
          <div className="discover-footer">
            {!hasSearchedOrProposed ? (
              <>
                <span className="practice-shortcut-hint">
                  Keep chatting until it’s clear, or search HSK cards anytime
                </span>
                <div className="draft-footer-right">
                  <button
                    type="button"
                    className="practice-tool-btn pressable"
                    disabled={busy || synthesizing}
                    onClick={() => void sendDiscovery("", true)}
                  >
                    <Search size={13} />
                    <span>Search HSK Cards</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="discover-footer-left">
                  <button
                    type="button"
                    className="practice-tool-btn pressable"
                    disabled={busy || synthesizing}
                    onClick={() => void sendDiscovery("", true)}
                    title="Re-search HSK cards based on your latest messages"
                  >
                    <Search size={13} />
                    <span>Re-search HSK</span>
                  </button>
                  <span className="practice-shortcut-hint">
                    {selectedIds.size} linked {selectedIds.size === 1 ? "card" : "cards"}
                  </span>
                </div>
                <div className="draft-footer-right">
                  <button
                    type="button"
                    className="practice-tool-btn active pressable"
                    disabled={!topicTitle.trim() || busy || synthesizing}
                    onClick={() => void handleAccept(true)}
                  >
                    <Plus size={14} />
                    <span>Add &amp; Practice</span>
                  </button>
                  <button
                    type="button"
                    className="deck-save-btn pressable"
                    disabled={!topicTitle.trim() || busy || synthesizing}
                    onClick={() => void handleAccept(false)}
                  >
                    {synthesizing ? (
                      <>
                        <Loader2 size={14} className="spin" />
                        <span>Building…</span>
                      </>
                    ) : (
                      <>
                        <Check size={14} strokeWidth={2.5} />
                        <span>Add to My Mindmap</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
