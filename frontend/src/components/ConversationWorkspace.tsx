import {
  AlertCircle,
  Archive,
  ArrowLeft,
  BookOpen,
  Check,
  History,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  MessageCircle,
  Mic,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  aiAdjustGrammarPoint,
  conversationCorrectApi,
  conversationTurnStreamApi,
  discoverMindmapTopicApi,
  fetchGrammarPoints,
  fetchSpeakAudioUrl,
  glossChineseApi,
  prefetchSpeakAudio,
  synthesizeMindmapNodeApi,
  type BilingualPart,
  type ConversationCardProposal,
  type ConversationCorrectResponse,
  type CorrectionTag,
  type MindmapSuggestedCard,
  type MindmapSynthesizeResponse,
} from "../api";
import type { MyMindmapState } from "../mindmapStore";
import type { PracticeCardEntry } from "../practiceStore";
import type { AiSettings, GrammarPoint } from "../types";
import { FormattedText } from "./FormattedText";
import { GrammarDetailSheet } from "./GrammarDetailSheet";
import { loadCustomGrammarPoints } from "./GrammarWorkspace";
import { HoverChineseTokens } from "./HoverChineseTokens";

interface ConversationWorkspaceProps {
  mindmap: MyMindmapState;
  practiceCards: Record<number, PracticeCardEntry>;
  aiSettings: AiSettings;
  onCreateMindmapNode: (
    synth: MindmapSynthesizeResponse,
    alsoAddToPractice: boolean
  ) => Promise<void>;
  onTogglePractice: (id: number) => void;
  onOpenSettings: () => void;
  initialPrompt?: { id: string; text: string } | null;
  onConsumeInitialPrompt?: () => void;
  onQueueAnkiCard?: (word: string, sentence: string, origin: string) => void;
  queuedAnkiWords?: Set<string>;
}

interface PartnerPersona {
  personality: string;
  systemPrompt: string;
  autoCorrect?: boolean;
  autoSpeak?: boolean;
}

interface AppliedCorrectionHistory {
  originalParts: BilingualPart[];
  correctedParts: BilingualPart[];
  explanation: string;
  tags: CorrectionTag[];
}

interface ProposalState {
  reply: string;
  noMatch: boolean;
  suggestedCards: MindmapSuggestedCard[];
  selectedIds: number[];
  title: string;
  intent: string;
  synthesizing: boolean;
  researching: boolean;
  /** Built card awaiting user review & optional edits before saving */
  builtCard: MindmapSynthesizeResponse | null;
  adjustInput: string;
  adjusting: boolean;
  saving: boolean;
  addedTitle: string | null;
  error: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parts: BilingualPart[];
  userHasZh?: boolean;
  correctionLoading?: boolean;
  correctionError?: string;
  correction?: ConversationCorrectResponse | null;
  /** Stored after user applies a correction — shown via History/Clock icon with zero re-prompting */
  appliedHistory?: AppliedCorrectionHistory | null;
  showHistory?: boolean;
  proposal?: ProposalState | null;
}

const PARTNER_STORAGE_KEY = "kuai-vocab:conv-partner-v1";
const CONV_ARCHIVE_STORAGE_KEY = "kuai-vocab:conv-archive-v1";
const MAX_ARCHIVED_CONVS = 40;

interface ArchivedConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

function makeSessionId(): string {
  return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function loadConversationArchive(): ArchivedConversation[] {
  try {
    const raw = window.localStorage.getItem(CONV_ARCHIVE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        Array.isArray(item.messages) &&
        item.messages.length > 0
    );
  } catch {
    return [];
  }
}

function saveConversationArchive(items: ArchivedConversation[]): void {
  try {
    window.localStorage.setItem(
      CONV_ARCHIVE_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_ARCHIVED_CONVS))
    );
    window.dispatchEvent(new CustomEvent("kuai:sync-dirty"));
  } catch {
    // ignore storage quota errors
  }
}

function deriveConversationTitle(msgs: ChatMessage[]): string {
  const firstUser = msgs.find((m) => m.role === "user") || msgs[0];
  if (!firstUser) return "Untitled Chat";
  const raw = (joinPartsZh(firstUser.parts) || joinPartsEn(firstUser.parts) || "").trim();
  const topicMatch = raw.match(/^\[Topic:\s*([^\]]+)\]/i);
  const clean = (topicMatch ? topicMatch[1] : raw).replace(/\s+/g, " ").trim();
  if (!clean) return "Untitled Chat";
  return clean.length > 46 ? `${clean.slice(0, 45)}…` : clean;
}

function sanitizeMessagesForArchive(msgs: ChatMessage[]): ChatMessage[] {
  return msgs.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts,
    userHasZh: m.userHasZh,
    appliedHistory: m.appliedHistory || null,
    showHistory: false,
    proposal: m.proposal
      ? {
          ...m.proposal,
          synthesizing: false,
          researching: false,
          adjusting: false,
          saving: false,
          error: "",
        }
      : null,
  }));
}

function formatArchiveDate(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

const PERSONALITY_PRESETS = [
  {
    label: "Casual Friend",
    value: "Warm, relaxed Mandarin friend in their 20s using natural everyday spoken Chinese.",
  },
  {
    label: "Patient Tutor",
    value: "Encouraging, clear Mandarin partner who keeps phrasing accessible and asks engaging follow-ups.",
  },
  {
    label: "Strict Native",
    value: "Direct, witty native speaker who speaks at natural speed with idioms and authentic phrasing.",
  },
  {
    label: "Daily Life Partner",
    value: "Curious daily-life conversation partner who likes talking about food, travel, work, and habits.",
  },
];

const STARTER_PROMPTS = [
  "你好，你今天过得怎么样？",
  "I had a really busy week, how about you?",
  "我昨天去了一个很有意思的咖啡馆。",
  "How do I naturally soften a refusal in Chinese?",
];

function renderSubtleTags(tags: CorrectionTag[], isNatural: boolean) {
  if (isNatural || tags.length === 0) {
    return (
      <span className="conv-tag-item">
        <span className="conv-sev-dot sev-natural" />
        <span>Natural</span>
      </span>
    );
  }
  return (
    <>
      {tags.includes("grammar") && (
        <span className="conv-tag-item">
          <span className="conv-sev-dot sev-grammar" />
          <span>Grammar</span>
        </span>
      )}
      {tags.includes("naturalness") && (
        <span className="conv-tag-item">
          <span className="conv-sev-dot sev-naturalness" />
          <span>Style</span>
        </span>
      )}
    </>
  );
}

function loadPartnerPersona(): PartnerPersona {
  try {
    const raw = window.localStorage.getItem(PARTNER_STORAGE_KEY);
    if (!raw)
      return {
        personality: "",
        systemPrompt: "",
        autoCorrect: false,
        autoSpeak: false,
      };
    const parsed = JSON.parse(raw);
    return {
      personality: typeof parsed?.personality === "string" ? parsed.personality : "",
      systemPrompt: typeof parsed?.systemPrompt === "string" ? parsed.systemPrompt : "",
      autoCorrect: Boolean(parsed?.autoCorrect),
      autoSpeak: Boolean(parsed?.autoSpeak),
    };
  } catch {
    return {
      personality: "",
      systemPrompt: "",
      autoCorrect: false,
      autoSpeak: false,
    };
  }
}

function isPrimarilyChinese(text: string): boolean {
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjkCount === 0) return false;
  const latinCount = (text.match(/[A-Za-z]/g) || []).length;
  return cjkCount * 2 >= latinCount;
}

function makeMsgId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function joinPartsZh(parts: BilingualPart[]): string {
  return parts.map((p) => p.zh).filter(Boolean).join(" ");
}

function joinPartsEn(parts: BilingualPart[]): string {
  return parts.map((p) => p.en).filter(Boolean).join(" ");
}

function proposalFromApi(p: ConversationCardProposal): ProposalState {
  return {
    reply: p.reply || "",
    noMatch: p.no_hsk_match,
    suggestedCards: p.suggested_cards || [],
    selectedIds: (p.suggested_cards || []).map((c) => c.id),
    title: p.suggested_topic?.title || "",
    intent: p.suggested_topic?.intent || "",
    synthesizing: false,
    researching: false,
    builtCard: null,
    adjustInput: "",
    adjusting: false,
    saving: false,
    addedTitle: null,
    error: "",
  };
}

export function ConversationWorkspace({
  mindmap,
  practiceCards,
  aiSettings,
  onCreateMindmapNode,
  onTogglePractice,
  onOpenSettings,
  initialPrompt = null,
  onConsumeInitialPrompt,
  onQueueAnkiCard,
  queuedAnkiWords,
}: ConversationWorkspaceProps) {
  const [activeSessionId, setActiveSessionId] = useState<string>(makeSessionId);
  const [archive, setArchive] = useState<ArchivedConversation[]>(loadConversationArchive);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveSearch, setArchiveSearch] = useState("");
  const [queuedToast, setQueuedToast] = useState<string | null>(null);
  const queuedToastTimerRef = useRef<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [flashcardMode, setFlashcardMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyStarted, setReplyStarted] = useState(false);
  const [flashcardLoading, setFlashcardLoading] = useState(false);
  const [sendError, setSendError] = useState("");
  const [inspectHskCard, setInspectHskCard] = useState<GrammarPoint | null>(null);
  const [hskMap, setHskMap] = useState<Map<number, GrammarPoint>>(new Map());

  const [partner, setPartner] = useState<PartnerPersona>(loadPartnerPersona);
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [partnerDraft, setPartnerDraft] = useState<PartnerPersona>(partner);

  // Voice input (Speech-to-Text) & Voice readout (Mandarin TTS)
  const [voiceLang, setVoiceLang] = useState<"zh-CN" | "en-US">("zh-CN");
  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [loadingAudioMsgId, setLoadingAudioMsgId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastPromptIdRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakSeqIdRef = useRef<number>(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);

  const hasAiKey = aiSettings.apiKey.trim().length > 0;
  const hasCustomPartner =
    partner.personality.trim().length > 0 || partner.systemPrompt.trim().length > 0;
  const customPoints = useMemo(() => loadCustomGrammarPoints(), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(PARTNER_STORAGE_KEY, JSON.stringify(partner));
    } catch {
      // ignore storage errors
    }
  }, [partner]);

  useEffect(() => {
    let cancelled = false;
    fetchGrammarPoints()
      .then((pts) => {
        if (cancelled) return;
        const m = new Map<number, GrammarPoint>();
        for (const p of pts) m.set(p.id, p);
        for (const cp of loadCustomGrammarPoints()) m.set(cp.id, cp);
        setHskMap(m);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, sending]);

  // Auto-save active conversation into the archive once streaming completes
  useEffect(() => {
    if (sending || messages.length === 0) return;
    const nowIso = new Date().toISOString();
    const cleanMsgs = sanitizeMessagesForArchive(messages);
    const title = deriveConversationTitle(cleanMsgs);
    setArchive((prev) => {
      const existing = prev.find((c) => c.id === activeSessionId);
      const entry: ArchivedConversation = {
        id: activeSessionId,
        title,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        messages: cleanMsgs,
      };
      const rest = prev.filter((c) => c.id !== activeSessionId);
      const next = [entry, ...rest].slice(0, MAX_ARCHIVED_CONVS);
      saveConversationArchive(next);
      return next;
    });
  }, [messages, sending, activeSessionId]);

  // Escape closes Archive modal
  useEffect(() => {
    if (!archiveOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setArchiveOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [archiveOpen]);

  // Cleanup audio & speech recognition on unmount
  useEffect(() => {
    return () => {
      if (queuedToastTimerRef.current !== null) {
        window.clearTimeout(queuedToastTimerRef.current);
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const stopVoiceInput = () => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      // Detach handlers first so no stale transcript fires after stopping
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
    }
    setInterimText((pending) => {
      if (pending.trim()) {
        setInput((prev) => {
          const base = prev.trimEnd();
          const sep = base ? (voiceLang === "zh-CN" ? "" : " ") : "";
          return `${base}${sep}${pending.trim()}`;
        });
      }
      return "";
    });
    setListening(false);
  };

  const handleToggleVoiceInput = () => {
    setVoiceError("");
    if (listening || recognitionRef.current) {
      stopVoiceInput();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SpeechRecognitionCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setVoiceError(
        "Voice input is not supported in this browser. Try Chrome, Edge, or Safari."
      );
      return;
    }
    try {
      const rec = new SpeechRecognitionCtor();
      rec.lang = voiceLang;
      rec.continuous = true;
      rec.interimResults = true;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onresult = (event: any) => {
        if (recognitionRef.current !== rec) return;
        let newlyFinal = "";
        let liveInterim = "";
        // Only process results from event.resultIndex onward so deleted text never reappears
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript || "";
          if (res.isFinal) {
            newlyFinal += text;
          } else {
            liveInterim += text;
          }
        }
        if (newlyFinal) {
          setInput((prev) => {
            const base = prev.trimEnd();
            const sep = base ? (voiceLang === "zh-CN" ? "" : " ") : "";
            return `${base}${sep}${newlyFinal.trim()}`;
          });
        }
        setInterimText(liveInterim);
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onerror = (event: any) => {
        if (recognitionRef.current !== rec) return;
        if (event.error === "not-allowed") {
          setVoiceError("Microphone permission denied. Allow mic access in browser settings.");
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          setVoiceError(`Voice input error: ${event.error}`);
        }
        recognitionRef.current = null;
        setInterimText("");
        setListening(false);
      };

      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        setInterimText("");
        setListening(false);
      };

      recognitionRef.current = rec;
      setListening(true);
      setInterimText("");
      rec.start();
    } catch (err) {
      recognitionRef.current = null;
      setVoiceError(err instanceof Error ? err.message : "Could not start voice input.");
      setListening(false);
    }
  };

  const stopSpeaking = () => {
    speakSeqIdRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setLoadingAudioMsgId(null);
    setSpeakingMsgId(null);
  };

  const playPartQueue = async (items: Array<{ key: string; zh: string }>) => {
    const valid = items.filter((it) => it.zh.trim().length > 0);
    if (valid.length === 0) return;
    stopSpeaking();
    const mySeq = speakSeqIdRef.current;

    // Kick off background prefetch for all blocks in the queue immediately
    for (const it of valid) {
      prefetchSpeakAudio(it.zh);
    }

    for (const it of valid) {
      if (speakSeqIdRef.current !== mySeq) return;
      setLoadingAudioMsgId(it.key);
      setSpeakingMsgId(null);
      try {
        const url = await fetchSpeakAudioUrl(it.zh);
        if (speakSeqIdRef.current !== mySeq) return;
        const audio = new Audio(url);
        audioRef.current = audio;
        setLoadingAudioMsgId(null);
        setSpeakingMsgId(it.key);
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          void audio.play().catch(() => resolve());
        });
      } catch {
        // continue to next block if one fails
      }
    }
    if (speakSeqIdRef.current === mySeq) {
      setLoadingAudioMsgId(null);
      setSpeakingMsgId(null);
    }
  };

  const handleSpeakMessage = async (partKey: string, zhText: string) => {
    const clean = (zhText || "").trim();
    if (!clean) return;
    if (speakingMsgId === partKey || loadingAudioMsgId === partKey) {
      stopSpeaking();
      return;
    }
    await playPartQueue([{ key: partKey, zh: clean }]);
  };

  useEffect(() => {
    if (!initialPrompt || !initialPrompt.text.trim()) return;
    if (lastPromptIdRef.current === initialPrompt.id) return;
    lastPromptIdRef.current = initialPrompt.id;
    onConsumeInitialPrompt?.();
    if (hasAiKey) {
      void handleSend(initialPrompt.text, true);
    } else {
      setMessages([]);
      setInput(initialPrompt.text);
    }
  }, [initialPrompt, hasAiKey, onConsumeInitialPrompt]);

  const buildHistoryPayload = (msgs: ChatMessage[]) =>
    msgs.map((m) => ({
      role: m.role,
      zh: joinPartsZh(m.parts),
      en: joinPartsEn(m.parts),
    }));

  const handleNewChat = () => {
    stopSpeaking();
    if (listening) stopVoiceInput();
    setActiveSessionId(makeSessionId());
    setMessages([]);
    setInput("");
    setFlashcardMode(false);
    setSendError("");
    inputRef.current?.focus();
  };

  const handleLoadArchived = (conv: ArchivedConversation) => {
    stopSpeaking();
    if (listening) stopVoiceInput();
    setActiveSessionId(conv.id);
    setMessages(conv.messages);
    setSendError("");
    setArchiveOpen(false);
  };

  const handleDeleteArchived = (convId: string) => {
    setArchive((prev) => {
      const next = prev.filter((c) => c.id !== convId);
      saveConversationArchive(next);
      return next;
    });
    if (convId === activeSessionId) {
      setActiveSessionId(makeSessionId());
      setMessages([]);
    }
  };

  const handleCreateCardFromHover = (word: string, sentenceZh: string) => {
    if (!onQueueAnkiCard) return;
    onQueueAnkiCard(word, sentenceZh, "Conversation");
    setQueuedToast(`Queued “${word}” for Anki Card Creator`);
    if (queuedToastTimerRef.current !== null) {
      window.clearTimeout(queuedToastTimerRef.current);
    }
    queuedToastTimerRef.current = window.setTimeout(() => {
      setQueuedToast(null);
      queuedToastTimerRef.current = null;
    }, 2000);
  };

  const handleSend = async (textOverride?: string, startFresh = false) => {
    if (listening) stopVoiceInput();
    const raw = (textOverride ?? input).trim();
    if (!raw || !hasAiKey || sending) return;
    if (startFresh) {
      setActiveSessionId(makeSessionId());
    }

    const useFlashcard = startFresh ? false : flashcardMode;
    setSending(true);
    setReplyStarted(false);
    setFlashcardLoading(false);
    setSendError("");
    setInput("");
    if (useFlashcard) setFlashcardMode(false);

    // Show optimistic pending user row respecting dominant language
    const tempUserId = makeMsgId();
    const tempAiId = makeMsgId();
    const isZh = isPrimarilyChinese(raw);
    const optimisticUser: ChatMessage = {
      id: tempUserId,
      role: "user",
      userHasZh: isZh,
      parts: [
        {
          zh: isZh ? raw : "",
          en: isZh ? "" : raw,
          tokens: [],
        },
      ],
    };

    const prevMessages = startFresh ? [] : messages;
    setMessages(startFresh ? [optimisticUser] : (prev) => [...prev, optimisticUser]);

    // Instant local glossing (<5 ms) when user writes in Chinese
    let localUserTokens: BilingualPart["tokens"] = [];
    if (isZh) {
      void glossChineseApi(raw).then((tokens) => {
        if (!tokens.length) return;
        localUserTokens = tokens;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== tempUserId) return m;
            // Only inject local tokens if server hasn't already attached finalized tokens
            const hasTokens = m.parts.some((p) => p.tokens && p.tokens.length > 0);
            if (hasTokens) return m;
            return {
              ...m,
              parts: m.parts.map((p, i) => (i === 0 ? { ...p, tokens } : p)),
            };
          })
        );
      });
    }

    let aiAdded = false;
    try {
      const res = await conversationTurnStreamApi(
        raw,
        buildHistoryPayload(prevMessages),
        useFlashcard,
        mindmap.nodes.map((n) => ({ id: n.id, title: n.title, intent: n.intent })),
        aiSettings,
        customPoints,
        partner.personality,
        partner.systemPrompt,
        {
          onUserUpdate: (userHasZh, parts, isFinalPart) => {
            if (!parts.length) return;
            if (isFinalPart) {
              for (const p of parts) {
                if (p.zh) prefetchSpeakAudio(p.zh);
              }
            }
            const mergedParts =
              !isFinalPart && isZh && localUserTokens.length > 0
                ? parts.map((p, i) =>
                    i === 0 && (!p.tokens || p.tokens.length === 0)
                      ? { ...p, tokens: localUserTokens }
                      : p
                  )
                : parts;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempUserId ? { ...m, userHasZh, parts: mergedParts } : m
              )
            );
          },
          onReplyUpdate: (parts, isFinalPart) => {
            if (!parts.length) return;
            if (isFinalPart) {
              for (const p of parts) {
                if (p.zh) prefetchSpeakAudio(p.zh);
              }
            }
            setReplyStarted(true);
            setMessages((prev) => {
              if (!aiAdded) {
                aiAdded = true;
                return [
                  ...prev,
                  {
                    id: tempAiId,
                    role: "assistant",
                    parts,
                    proposal: null,
                  },
                ];
              }
              return prev.map((m) => (m.id === tempAiId ? { ...m, parts } : m));
            });
          },
          onFlashcardLoading: () => {
            setFlashcardLoading(true);
          },
        }
      );

      const shouldAutoCorrect = Boolean(partner.autoCorrect && res.user_has_zh);
      const finalizedUser: ChatMessage = {
        id: tempUserId,
        role: "user",
        userHasZh: res.user_has_zh,
        parts: res.user_parts,
        correctionLoading: shouldAutoCorrect,
      };

      const aiMsg: ChatMessage = {
        id: tempAiId,
        role: "assistant",
        parts: res.reply_parts,
        proposal: res.card_proposal ? proposalFromApi(res.card_proposal) : null,
      };

      setMessages((prev) => {
        const hasAi = prev.some((m) => m.id === tempAiId);
        const updated = prev.map((m) => {
          if (m.id === tempUserId) return finalizedUser;
          if (m.id === tempAiId) return aiMsg;
          return m;
        });
        return hasAi ? updated : updated.concat(aiMsg);
      });

      // Prefetch any remaining finalized blocks
      for (const p of res.user_parts) if (p.zh) prefetchSpeakAudio(p.zh);
      for (const p of res.reply_parts) if (p.zh) prefetchSpeakAudio(p.zh);

      if (partner.autoSpeak && res.reply_parts.length > 0) {
        void playPartQueue(
          res.reply_parts.map((p, idx) => ({
            key: `${tempAiId}:${idx}`,
            zh: p.zh,
          }))
        );
      }

      if (shouldAutoCorrect) {
        const priorHistory = buildHistoryPayload(prevMessages);
        const originalParts = res.user_parts;
        void conversationCorrectApi(
          joinPartsZh(originalParts),
          joinPartsEn(originalParts),
          priorHistory,
          aiSettings
        )
          .then((cRes) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== tempUserId) return m;
                const finalParts =
                  !cRes.is_natural && cRes.corrected_parts.length > 0
                    ? cRes.corrected_parts
                    : originalParts;
                return {
                  ...m,
                  parts: finalParts,
                  correctionLoading: false,
                  correction: null,
                  correctionError: "",
                  appliedHistory: {
                    originalParts,
                    correctedParts: finalParts,
                    explanation: cRes.explanation,
                    tags: cRes.is_natural ? [] : cRes.tags,
                  },
                  showHistory: false,
                };
              })
            );
          })
          .catch((err) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempUserId
                  ? {
                      ...m,
                      correctionLoading: false,
                      correctionError:
                        err instanceof Error ? err.message : "Could not auto-correct.",
                    }
                  : m
              )
            );
          });
      }
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Could not send message.");
      setMessages(prevMessages);
      setInput(raw);
      if (useFlashcard) setFlashcardMode(true);
    } finally {
      setSending(false);
      setReplyStarted(false);
      setFlashcardLoading(false);
    }
  };

  const handleWandCorrect = async (msgId: string) => {
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const target = messages[idx];
    if (target.correctionLoading) return;

    // Toggle closed if already showing correction preview
    if (target.correction) {
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, correction: null, correctionError: "" } : m))
      );
      return;
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, correctionLoading: true, correctionError: "" } : m
      )
    );

    try {
      const priorHistory = buildHistoryPayload(messages.slice(0, idx));
      const res = await conversationCorrectApi(
        joinPartsZh(target.parts),
        joinPartsEn(target.parts),
        priorHistory,
        aiSettings
      );
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msgId) return m;
          if (res.is_natural) {
            return {
              ...m,
              correctionLoading: false,
              correction: null,
              appliedHistory: {
                originalParts: m.parts,
                correctedParts: m.parts,
                explanation: res.explanation,
                tags: [],
              },
              showHistory: true,
            };
          }
          return { ...m, correctionLoading: false, correction: res };
        })
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                correctionLoading: false,
                correctionError:
                  err instanceof Error ? err.message : "Could not check Chinese.",
              }
            : m
        )
      );
    }
  };

  const handleApplyCorrection = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msgId || !m.correction) return m;
        const historyRecord: AppliedCorrectionHistory = {
          originalParts: m.parts,
          correctedParts: m.correction.corrected_parts,
          explanation: m.correction.explanation,
          tags: m.correction.tags || [],
        };
        return {
          ...m,
          parts: m.correction.corrected_parts,
          correction: null,
          correctionError: "",
          appliedHistory: historyRecord,
          showHistory: false,
        };
      })
    );
  };

  const handleToggleHistory = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, showHistory: !m.showHistory } : m
      )
    );
  };

  const handleDismissCorrection = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, correction: null, correctionError: "" } : m
      )
    );
  };

  const updateProposal = (
    msgId: string,
    updater: (p: ProposalState) => ProposalState
  ) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.proposal ? { ...m, proposal: updater(m.proposal) } : m
      )
    );
  };

  const handleResearchProposal = async (msgId: string) => {
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const msg = messages[idx];
    if (!msg.proposal || msg.proposal.researching) return;

    updateProposal(msgId, (p) => ({ ...p, researching: true, error: "" }));
    try {
      const historyText = messages.slice(0, idx + 1).map((m) => ({
        role: m.role,
        content: `${joinPartsZh(m.parts)} — ${joinPartsEn(m.parts)}`,
      }));
      const matchedSoFar = msg.proposal.suggestedCards.map((c) => ({
        ...c,
        selected: msg.proposal!.selectedIds.includes(c.id),
      }));
      const queryMsg = msg.proposal.title
        ? `${msg.proposal.title}: ${msg.proposal.intent}`
        : "";
      const res = await discoverMindmapTopicApi(
        queryMsg,
        historyText,
        mindmap.nodes.map((n) => ({ id: n.id, title: n.title, intent: n.intent })),
        aiSettings,
        customPoints,
        matchedSoFar,
        true
      );
      updateProposal(msgId, (p) => {
        const merged = new Map<number, MindmapSuggestedCard>();
        for (const c of res.suggested_cards) merged.set(c.id, c);
        for (const old of p.suggestedCards) {
          if (!merged.has(old.id)) merged.set(old.id, old);
        }
        return {
          ...p,
          researching: false,
          reply: res.reply || p.reply,
          noMatch: res.no_hsk_match,
          suggestedCards: Array.from(merged.values()),
          selectedIds: res.suggested_cards.map((c) => c.id),
          title: res.suggested_topic.title || p.title,
          intent: res.suggested_topic.intent || p.intent,
        };
      });
    } catch (err) {
      updateProposal(msgId, (p) => ({
        ...p,
        researching: false,
        error: err instanceof Error ? err.message : "Could not search HSK catalog.",
      }));
    }
  };

  // Step 1 -> Step 2: Synthesize & preview the card WITHOUT adding it yet
  const handleBuildPreview = async (msgId: string) => {
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const msg = messages[idx];
    const prop = msg.proposal;
    if (!prop || !prop.title.trim() || prop.synthesizing) return;

    updateProposal(msgId, (p) => ({ ...p, synthesizing: true, error: "" }));
    try {
      const convoNotes = messages
        .slice(Math.max(0, idx - 8), idx + 1)
        .map(
          (m) =>
            `${m.role === "user" ? "Learner" : "Partner"}: ${joinPartsZh(m.parts)} (${joinPartsEn(m.parts)})`
        )
        .join("\n");

      const synth = await synthesizeMindmapNodeApi(
        prop.title.trim(),
        prop.intent.trim(),
        prop.selectedIds,
        convoNotes,
        aiSettings,
        customPoints
      );
      updateProposal(msgId, (p) => ({
        ...p,
        synthesizing: false,
        builtCard: synth,
      }));
    } catch (err) {
      updateProposal(msgId, (p) => ({
        ...p,
        synthesizing: false,
        error: err instanceof Error ? err.message : "Could not build card preview.",
      }));
    }
  };

  // Prompt AI to tweak the built card preview before saving
  const handleAdjustBuiltCard = async (msgId: string) => {
    const msg = messages.find((m) => m.id === msgId);
    const prop = msg?.proposal;
    if (!prop?.builtCard || !prop.adjustInput.trim() || prop.adjusting) return;

    const instruction = prop.adjustInput.trim();
    updateProposal(msgId, (p) => ({ ...p, adjusting: true, error: "" }));
    try {
      const asPoint: GrammarPoint = {
        id: 29999,
        hsk_level: "My Mindmap",
        hsk_order: 9,
        cluster_id: "personal",
        cluster_name: "My Mindmap",
        cluster_color: "#0071e3",
        subcategory: prop.builtCard.intent || "Personal Topic",
        importance: 1,
        pattern: prop.builtCard.pattern,
        short_title: prop.builtCard.title,
        when_to_use: prop.builtCard.summary,
        how_to_use: prop.builtCard.how_to_use,
        examples: prop.builtCard.examples,
      };
      const res = await aiAdjustGrammarPoint(asPoint, instruction, aiSettings, customPoints);
      const u = res.point;
      updateProposal(msgId, (p) => ({
        ...p,
        adjusting: false,
        adjustInput: "",
        builtCard: p.builtCard
          ? {
              ...p.builtCard,
              title: u.short_title || p.builtCard.title,
              pattern: u.pattern || p.builtCard.pattern,
              summary: u.when_to_use || p.builtCard.summary,
              how_to_use: u.how_to_use || p.builtCard.how_to_use,
              examples: u.examples && u.examples.length > 0 ? u.examples : p.builtCard.examples,
            }
          : null,
      }));
    } catch (err) {
      updateProposal(msgId, (p) => ({
        ...p,
        adjusting: false,
        error: err instanceof Error ? err.message : "Could not adjust card.",
      }));
    }
  };

  // Final Step: User explicitly confirms saving the reviewed card to My Mindmap
  const handleConfirmSaveBuiltCard = async (msgId: string, alsoPractice: boolean) => {
    const msg = messages.find((m) => m.id === msgId);
    const prop = msg?.proposal;
    if (!prop?.builtCard || !prop.builtCard.title.trim() || prop.saving) return;

    updateProposal(msgId, (p) => ({ ...p, saving: true, error: "" }));
    try {
      await onCreateMindmapNode(prop.builtCard, alsoPractice);
      const savedTitle = prop.builtCard.title.trim();
      updateProposal(msgId, (p) => ({
        ...p,
        saving: false,
        addedTitle: savedTitle,
      }));
    } catch (err) {
      updateProposal(msgId, (p) => ({
        ...p,
        saving: false,
        error: err instanceof Error ? err.message : "Could not save Mindmap card.",
      }));
    }
  };

  return (
    <div className="conv-shell">
      {/* Translucent top bar (§12 Materials) */}
      <header className="conv-topbar">
        <div className="conv-topbar-left">
          <h1 className="conv-title">Conversation Mode</h1>
        </div>
        <div className="conv-topbar-actions">
          <button
            type="button"
            className={`conv-new-btn pressable${partner.autoSpeak ? " is-active" : ""}`}
            onClick={() => {
              const next: PartnerPersona = {
                ...partner,
                autoSpeak: !partner.autoSpeak,
              };
              setPartner(next);
              try {
                window.localStorage.setItem(PARTNER_STORAGE_KEY, JSON.stringify(next));
                window.dispatchEvent(new CustomEvent("kuai:sync-dirty"));
              } catch {
                // ignore storage errors
              }
            }}
            title="Automatically read AI replies aloud in Mandarin"
          >
            <Volume2 size={14} />
            <span>Auto-Read</span>
            {partner.autoSpeak && <span className="conv-active-dot" />}
          </button>
          <button
            type="button"
            className={`conv-new-btn pressable${partner.autoCorrect ? " is-active" : ""}`}
            onClick={() => {
              const next: PartnerPersona = {
                ...partner,
                autoCorrect: !partner.autoCorrect,
              };
              setPartner(next);
              try {
                window.localStorage.setItem(PARTNER_STORAGE_KEY, JSON.stringify(next));
                window.dispatchEvent(new CustomEvent("kuai:sync-dirty"));
              } catch {
                // ignore storage errors
              }
            }}
            title="Automatically correct your Chinese messages after sending and show changes via the clock icon"
          >
            <Wand2 size={14} />
            <span>Auto-Correct</span>
            {partner.autoCorrect && <span className="conv-active-dot" />}
          </button>
          <button
            type="button"
            className={`conv-new-btn pressable${hasCustomPartner ? " has-dot" : ""}`}
            onClick={() => {
              setPartnerDraft(partner);
              setPartnerModalOpen(true);
            }}
            title="Customize partner personality and system prompt"
          >
            <SlidersHorizontal size={14} />
            <span>Partner</span>
            {hasCustomPartner && <span className="conv-active-dot" />}
          </button>
          <button
            type="button"
            className={`conv-new-btn pressable${archiveOpen ? " is-active" : ""}`}
            onClick={() => {
              setArchiveSearch("");
              setArchiveOpen(true);
            }}
            title="Browse & load past conversations"
          >
            <Archive size={14} />
            <span>Archive</span>
            {archive.length > 0 && (
              <span className="conv-archive-count">{archive.length}</span>
            )}
          </button>
          <button
            type="button"
            className="conv-new-btn pressable"
            onClick={handleNewChat}
            disabled={messages.length === 0 && !input}
            title="Start a fresh conversation"
          >
            <SquarePen size={14} />
            <span>New Chat</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Thread */}
      <div className="conv-scroll">
        {!hasAiKey ? (
          <div className="conv-empty-center">
            <div className="practice-key-banner" style={{ maxWidth: 560 }}>
              <div className="practice-key-banner-left">
                <KeyRound size={17} />
                <div>
                  <strong>AI API key required</strong>
                  <p>
                    Add a DeepSeek, OpenAI, Gemini, or custom API key in AI Settings to
                    start bilingual conversations and create Mindmap cards.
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
          </div>
        ) : messages.length === 0 ? (
          <div className="conv-empty-center">
            <div className="conv-empty-icon">
              <MessageCircle size={26} strokeWidth={1.7} />
            </div>
            <h2>Start talking in Chinese or English</h2>
            <p className="conv-empty-desc">
              Toggle <strong>Flashcard Mode</strong> anytime to turn a concept from the
              chat into a Mindmap card.
            </p>
            <div className="discover-starters" style={{ justifyContent: "center" }}>
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="sample-chip pressable"
                  onClick={() => void handleSend(prompt)}
                  disabled={sending}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="conv-thread">
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              const hasAppliedHistory = Boolean(msg.appliedHistory);
              const showWand =
                isUser &&
                Boolean(msg.userHasZh) &&
                !hasAppliedHistory &&
                !partner.autoCorrect;
              const showAutoSpinner =
                isUser && Boolean(msg.correctionLoading) && !hasAppliedHistory;
              const hadActualChanges = Boolean(
                msg.appliedHistory && msg.appliedHistory.tags.length > 0
              );

              return (
                <motion.div
                  key={msg.id}
                  className={`conv-turn ${isUser ? "is-user" : "is-ai"}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.28 }}
                >
                  <div className="conv-rows-wrap">
                    <div className="conv-rows-stack">
                      {msg.parts.map((part, pIdx) => {
                        const partAudioKey = `${msg.id}:${pIdx}`;
                        const isPartSpeaking = speakingMsgId === partAudioKey;
                        const isPartLoading = loadingAudioMsgId === partAudioKey;
                        return (
                          <div
                            key={pIdx}
                            className={`conv-split-row ${isUser ? "row-user" : "row-ai"}`}
                          >
                            <div className="conv-col conv-col-zh">
                              <div className="conv-col-zh-text">
                                {part.zh ? (
                                  <HoverChineseTokens
                                    tokens={part.tokens}
                                    fallbackText={part.zh}
                                    sentenceZh={part.zh}
                                    queuedWords={queuedAnkiWords}
                                    onCreateCard={
                                      onQueueAnkiCard
                                        ? handleCreateCardFromHover
                                        : undefined
                                    }
                                  />
                                ) : (
                                  <span className="conv-pending-shimmer">Translating…</span>
                                )}
                              </div>
                              {part.zh && (
                                <button
                                  type="button"
                                  className={`conv-part-speak-btn pressable${
                                    isPartSpeaking ? " is-speaking" : ""
                                  }`}
                                  onClick={() =>
                                    void handleSpeakMessage(partAudioKey, part.zh)
                                  }
                                  disabled={isPartLoading}
                                  title={
                                    isPartSpeaking
                                      ? "Stop reading aloud"
                                      : "Read this Chinese block aloud"
                                  }
                                  aria-label={
                                    isPartSpeaking
                                      ? "Stop reading aloud"
                                      : "Read Chinese aloud"
                                  }
                                >
                                  {isPartLoading ? (
                                    <Loader2 size={13} className="spin" />
                                  ) : (
                                    <Volume2 size={13} />
                                  )}
                                </button>
                              )}
                            </div>
                            <div className="conv-divider" aria-hidden="true" />
                            <div className="conv-col conv-col-en">
                              {part.en ? (
                                <span>{part.en}</span>
                              ) : (
                                <span className="conv-pending-shimmer">Translating…</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Fixed-width right-side tool slot (Wand / Clock only) so all rows & center dividers stay aligned */}
                    <div className="conv-row-tools">
                      {hasAppliedHistory ? (
                        <button
                          type="button"
                          className={`conv-wand-btn conv-history-btn pressable${
                            msg.showHistory ? " active" : ""
                          }${hadActualChanges ? " has-changes" : ""}`}
                          onClick={() => handleToggleHistory(msg.id)}
                          title={
                            hadActualChanges
                              ? "View auto-corrected changes"
                              : "View correction check (Natural)"
                          }
                          aria-label="View correction history"
                        >
                          <History size={15} />
                        </button>
                      ) : showAutoSpinner ? (
                        <span
                          className="conv-wand-btn is-checking"
                          title="Checking & correcting your Chinese…"
                          aria-label="Checking Chinese"
                        >
                          <Loader2 size={15} className="spin" />
                        </span>
                      ) : showWand ? (
                        <button
                          type="button"
                          className={`conv-wand-btn pressable${
                            msg.correction ? " active" : ""
                          }`}
                          onClick={() => void handleWandCorrect(msg.id)}
                          disabled={msg.correctionLoading || sending}
                          title="Check & correct your Chinese"
                          aria-label="Check and correct Chinese"
                        >
                          {msg.correctionLoading ? (
                            <Loader2 size={15} className="spin" />
                          ) : (
                            <Wand2 size={15} />
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Correction Error */}
                  {msg.correctionError && (
                    <p className="ai-prompt-status err" style={{ marginTop: "0.35rem" }}>
                      {msg.correctionError}
                    </p>
                  )}

                  {/* Saved Correction History Panel (zero re-prompting!) */}
                  <AnimatePresence>
                    {msg.appliedHistory && msg.showHistory && (
                      <motion.div
                        className="conv-correction-card"
                        initial={{ opacity: 0, y: -4, scale: 0.99 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.99 }}
                        transition={{ type: "spring", bounce: 0, duration: 0.24 }}
                      >
                        <div className="conv-correction-head">
                          <div className="conv-tag-row">
                            <span className="conv-history-tag-prefix">Edit History</span>
                            {renderSubtleTags(
                              msg.appliedHistory.tags,
                              msg.appliedHistory.tags.length === 0
                            )}
                          </div>
                          <button
                            type="button"
                            className="icon-btn pressable"
                            onClick={() => handleToggleHistory(msg.id)}
                            aria-label="Close history"
                          >
                            <X size={14} />
                          </button>
                        </div>

                        {joinPartsZh(msg.appliedHistory.originalParts) !==
                          joinPartsZh(msg.appliedHistory.correctedParts) && (
                          <div className="conv-history-orig">
                            <span className="conv-history-label">Original</span>
                            <span className="conv-history-text">
                              {joinPartsZh(msg.appliedHistory.originalParts)}
                            </span>
                          </div>
                        )}

                        {msg.appliedHistory.explanation && (
                          <div className="conv-correction-explain">
                            <FormattedText text={msg.appliedHistory.explanation} />
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Inline Correction Sheet (before applying) */}
                  <AnimatePresence>
                    {msg.correction && (
                      <motion.div
                        className="conv-correction-card"
                        initial={{ opacity: 0, y: -4, scale: 0.99 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.99 }}
                        transition={{ type: "spring", bounce: 0, duration: 0.24 }}
                      >
                        <div className="conv-correction-head">
                          <div className="conv-tag-row">
                            {renderSubtleTags(
                              msg.correction.tags || [],
                              msg.correction.is_natural
                            )}
                          </div>
                          <button
                            type="button"
                            className="icon-btn pressable"
                            onClick={() => handleDismissCorrection(msg.id)}
                            aria-label="Dismiss correction"
                          >
                            <X size={14} />
                          </button>
                        </div>

                        {msg.correction.explanation && (
                          <div className="conv-correction-explain">
                            <FormattedText text={msg.correction.explanation} />
                          </div>
                        )}

                        {!msg.correction.is_natural &&
                          msg.correction.corrected_parts.length > 0 && (
                            <div className="conv-correction-preview">
                              {msg.correction.corrected_parts.map((cp, ci) => (
                                <div key={ci} className="conv-correction-line">
                                  <div className="conv-correction-zh">
                                    <HoverChineseTokens
                                      tokens={cp.tokens}
                                      fallbackText={cp.zh}
                                    />
                                  </div>
                                  {cp.en && (
                                    <div className="conv-correction-en">{cp.en}</div>
                                  )}
                                </div>
                              ))}
                              <div className="conv-correction-actions">
                                <button
                                  type="button"
                                  className="deck-save-btn pressable"
                                  onClick={() => handleApplyCorrection(msg.id)}
                                >
                                  <Check size={14} strokeWidth={2.5} />
                                  <span>Apply correction</span>
                                </button>
                              </div>
                            </div>
                          )}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Inline Flashcard / Mindmap Card Proposal */}
                  {msg.proposal && (
                    <motion.div
                      className="conv-proposal-card"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ type: "spring", bounce: 0, duration: 0.28 }}
                    >
                      {msg.proposal.addedTitle ? (
                        <div className="conv-proposal-added">
                          <Check size={15} strokeWidth={2.5} />
                          <span>
                            Saved <strong>{msg.proposal.addedTitle}</strong> to My Mindmap
                          </span>
                        </div>
                      ) : msg.proposal.builtCard ? (
                        /* Step 2: Real Mindmap Card Preview + AI Prompt bar before saving */
                        <div className="conv-built-preview">
                          <div className="conv-proposal-head">
                            <div className="settings-title-row">
                              <Sparkles
                                size={15}
                                strokeWidth={2.1}
                                style={{ color: "var(--accent)" }}
                              />
                              <strong>Card Preview</strong>
                            </div>
                            <button
                              type="button"
                              className="practice-tool-btn pressable"
                              disabled={msg.proposal.saving || msg.proposal.adjusting}
                              onClick={() =>
                                updateProposal(msg.id, (p) => ({ ...p, builtCard: null }))
                              }
                            >
                              <ArrowLeft size={13} />
                              <span>Back to HSK links</span>
                            </button>
                          </div>

                          <div className="conv-card-real-preview">
                            <div className="conv-card-real-head">
                              <div className="conv-card-real-title-row">
                                <h3 className="conv-card-real-title">
                                  {msg.proposal.builtCard.title}
                                </h3>
                                {msg.proposal.builtCard.pattern && (
                                  <span className="hsk-level-pill small">
                                    {msg.proposal.builtCard.pattern}
                                  </span>
                                )}
                              </div>
                              {msg.proposal.builtCard.intent && (
                                <p className="conv-card-real-intent">
                                  {msg.proposal.builtCard.intent}
                                </p>
                              )}
                            </div>

                            {msg.proposal.builtCard.summary && (
                              <div className="conv-card-real-section">
                                <span className="discover-section-label">
                                  When &amp; Which to Use
                                </span>
                                <FormattedText text={msg.proposal.builtCard.summary} />
                              </div>
                            )}

                            {msg.proposal.builtCard.how_to_use && (
                              <div className="conv-card-real-section">
                                <span className="discover-section-label">How to Use</span>
                                <FormattedText text={msg.proposal.builtCard.how_to_use} />
                              </div>
                            )}

                            {msg.proposal.builtCard.examples.length > 0 && (
                              <div className="conv-built-examples">
                                <span className="discover-section-label">
                                  Examples ({msg.proposal.builtCard.examples.length})
                                </span>
                                {msg.proposal.builtCard.examples.map((ex, eIdx) => (
                                  <div key={eIdx} className="conv-built-ex-item">
                                    <div className="conv-built-ex-zh">{ex.zh}</div>
                                    <div className="conv-built-ex-py">{ex.pinyin}</div>
                                    <div className="conv-built-ex-en">{ex.en}</div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* AI Adjust prompt on built preview */}
                          <form
                            className="ai-prompt-card"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAdjustBuiltCard(msg.id);
                            }}
                          >
                            <div className="ai-prompt-form">
                              <Sparkles size={14} className="ai-prompt-icon" />
                              <input
                                type="text"
                                className="ai-prompt-input"
                                value={msg.proposal.adjustInput}
                                onChange={(e) =>
                                  updateProposal(msg.id, (p) => ({
                                    ...p,
                                    adjustInput: e.target.value,
                                  }))
                                }
                                placeholder="Ask AI to tweak this card before saving…"
                                disabled={msg.proposal.adjusting || msg.proposal.saving}
                              />
                              <button
                                type="submit"
                                className="ai-prompt-send pressable"
                                disabled={
                                  !msg.proposal.adjustInput.trim() ||
                                  msg.proposal.adjusting ||
                                  msg.proposal.saving
                                }
                                aria-label="Adjust card with AI"
                              >
                                {msg.proposal.adjusting ? (
                                  <Loader2 size={13} className="spin" />
                                ) : (
                                  <Send size={13} />
                                )}
                              </button>
                            </div>
                          </form>

                          {msg.proposal.error && (
                            <p className="ai-prompt-status err">{msg.proposal.error}</p>
                          )}

                          <div className="conv-proposal-actions">
                            <button
                              type="button"
                              className="practice-tool-btn active pressable"
                              disabled={
                                !msg.proposal.builtCard.title.trim() ||
                                msg.proposal.saving ||
                                msg.proposal.adjusting
                              }
                              onClick={() => void handleConfirmSaveBuiltCard(msg.id, true)}
                            >
                              <Plus size={14} />
                              <span>Save &amp; Practice</span>
                            </button>
                            <button
                              type="button"
                              className="deck-save-btn pressable"
                              disabled={
                                !msg.proposal.builtCard.title.trim() ||
                                msg.proposal.saving ||
                                msg.proposal.adjusting
                              }
                              onClick={() => void handleConfirmSaveBuiltCard(msg.id, false)}
                            >
                              {msg.proposal.saving ? (
                                <>
                                  <Loader2 size={14} className="spin" />
                                  <span>Saving…</span>
                                </>
                              ) : (
                                <>
                                  <Check size={14} strokeWidth={2.5} />
                                  <span>Save to My Mindmap</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* Step 1: Select HSK cards & topic scope, then Build & Preview */
                        <>
                          <div className="conv-proposal-head">
                            <div className="settings-title-row">
                              <Sparkles
                                size={15}
                                strokeWidth={2.1}
                                style={{ color: "var(--accent)" }}
                              />
                              <strong>Mindmap Card Draft</strong>
                            </div>
                            <button
                              type="button"
                              className="practice-tool-btn pressable"
                              disabled={msg.proposal.researching || msg.proposal.synthesizing}
                              onClick={() => void handleResearchProposal(msg.id)}
                            >
                              {msg.proposal.researching ? (
                                <Loader2 size={13} className="spin" />
                              ) : (
                                <Search size={13} />
                              )}
                              <span>Re-search HSK</span>
                            </button>
                          </div>

                          {msg.proposal.reply && (
                            <div className="conv-proposal-note">
                              <FormattedText text={msg.proposal.reply} />
                            </div>
                          )}

                          {msg.proposal.noMatch ? (
                            <div className="discover-nomatch-note">
                              <AlertCircle size={15} />
                              <span>
                                No direct HSK card matched — you can still build this as a
                                custom Mindmap topic below.
                              </span>
                            </div>
                          ) : msg.proposal.suggestedCards.length > 0 ? (
                            <div className="discover-cards-section">
                              <div className="discover-section-label">
                                <Link2 size={13} />
                                <span>
                                  Linked HSK Reference Cards (
                                  {msg.proposal.selectedIds.length} of{" "}
                                  {msg.proposal.suggestedCards.length} selected)
                                </span>
                              </div>
                              <div className="discover-cards-list">
                                {msg.proposal.suggestedCards.map((c) => {
                                  const checked = msg.proposal!.selectedIds.includes(c.id);
                                  return (
                                    <div
                                      key={c.id}
                                      className={`discover-card-pick${
                                        checked ? " selected" : ""
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        className="discover-card-check pressable"
                                        onClick={() =>
                                          updateProposal(msg.id, (p) => ({
                                            ...p,
                                            selectedIds: checked
                                              ? p.selectedIds.filter((id) => id !== c.id)
                                              : [...p.selectedIds, c.id],
                                          }))
                                        }
                                        aria-pressed={checked}
                                      >
                                        <span
                                          className={`discover-checkbox${
                                            checked ? " checked" : ""
                                          }`}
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
                                          {c.why && (
                                            <p className="discover-card-why">{c.why}</p>
                                          )}
                                        </div>
                                      </button>
                                      <button
                                        type="button"
                                        className="icon-btn pressable"
                                        onClick={() => {
                                          const found = hskMap.get(c.id);
                                          if (found) setInspectHskCard(found);
                                        }}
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

                          <div className="discover-proposal-box">
                            <span className="discover-section-label">
                              Mindmap Topic (editable)
                            </span>
                            <div className="discover-proposal-fields">
                              <input
                                type="text"
                                className="field-input-sm"
                                value={msg.proposal.title}
                                onChange={(e) =>
                                  updateProposal(msg.id, (p) => ({
                                    ...p,
                                    title: e.target.value,
                                  }))
                                }
                                placeholder="Topic title"
                                aria-label="Topic title"
                              />
                              <input
                                type="text"
                                className="field-input-sm"
                                value={msg.proposal.intent}
                                onChange={(e) =>
                                  updateProposal(msg.id, (p) => ({
                                    ...p,
                                    intent: e.target.value,
                                  }))
                                }
                                placeholder="What this helps you express…"
                                aria-label="Topic intent"
                              />
                            </div>
                          </div>

                          {msg.proposal.error && (
                            <p className="ai-prompt-status err">{msg.proposal.error}</p>
                          )}

                          <div className="conv-proposal-actions">
                            <button
                              type="button"
                              className="deck-save-btn pressable"
                              disabled={
                                !msg.proposal.title.trim() ||
                                msg.proposal.synthesizing ||
                                msg.proposal.researching
                              }
                              onClick={() => void handleBuildPreview(msg.id)}
                            >
                              {msg.proposal.synthesizing ? (
                                <>
                                  <Loader2 size={14} className="spin" />
                                  <span>Building preview…</span>
                                </>
                              ) : (
                                <>
                                  <Sparkles size={14} />
                                  <span>Build &amp; Preview Card</span>
                                </>
                              )}
                            </button>
                          </div>
                        </>
                      )}
                    </motion.div>
                  )}
                </motion.div>
              );
            })}

            {sending && (!replyStarted || flashcardLoading) && (
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>
                  {flashcardLoading || flashcardMode
                    ? "Searching HSK cards…"
                    : "Translating…"}
                </span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Floating Translucent Composer Bar */}
      {hasAiKey && (
        <div className="conv-composer-wrap">
          {(sendError || voiceError) && (
            <p className="ai-prompt-status err" style={{ marginBottom: "0.45rem" }}>
              {voiceError || sendError}
            </p>
          )}
          <form
            className={`conv-composer${flashcardMode ? " flashcard-active" : ""}${
              listening ? " is-listening" : ""
            }`}
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
          >
            <button
              type="button"
              className={`conv-mode-pill pressable${flashcardMode ? " active" : ""}`}
              onClick={() => setFlashcardMode((v) => !v)}
              title="Toggle Flashcard Mode: query HSK database and create a Mindmap card from this chat"
              aria-pressed={flashcardMode}
            >
              <Layers size={14} />
              <span>Flashcard Mode</span>
            </button>

            <textarea
              ref={inputRef}
              className="conv-input"
              rows={1}
              value={
                interimText
                  ? `${input}${input.trimEnd() && voiceLang !== "zh-CN" ? " " : ""}${interimText}`
                  : input
              }
              onChange={(e) => {
                // If user manually edits/deletes text while listening, stop dictation cleanly
                if (listening) stopVoiceInput();
                setInput(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && listening) {
                  e.preventDefault();
                  stopVoiceInput();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                listening
                  ? `Listening (${voiceLang === "zh-CN" ? "Mandarin" : "English"})…`
                  : flashcardMode
                  ? "Describe what card to create from this chat (e.g. 'make a card for how to use 差点')…"
                  : "Message in Chinese or English…"
              }
              disabled={sending}
            />

            <div className="conv-voice-group">
              <button
                type="button"
                className="conv-voice-lang pressable"
                onClick={() => {
                  if (listening) stopVoiceInput();
                  setVoiceLang((l) => (l === "zh-CN" ? "en-US" : "zh-CN"));
                }}
                disabled={sending}
                title={`Voice input language: ${
                  voiceLang === "zh-CN" ? "Mandarin Chinese" : "English"
                } (click to switch)`}
                aria-label="Switch voice input language"
              >
                {voiceLang === "zh-CN" ? "中" : "EN"}
              </button>
              <button
                type="button"
                className={`conv-mic-btn pressable${listening ? " is-recording" : ""}`}
                onClick={handleToggleVoiceInput}
                disabled={sending}
                title={
                  listening
                    ? "Stop voice input (Esc)"
                    : `Speak in ${voiceLang === "zh-CN" ? "Mandarin" : "English"}`
                }
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                aria-pressed={listening}
              >
                {listening ? (
                  <>
                    <Square size={11} fill="currentColor" />
                    <span className="conv-mic-stop-label">Stop</span>
                  </>
                ) : (
                  <Mic size={15} />
                )}
              </button>
            </div>

            <button
              type="submit"
              className="conv-send-btn pressable"
              disabled={!input.trim() || sending}
              aria-label="Send message"
            >
              {sending ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
            </button>
          </form>
        </div>
      )}

      {/* Subtle toast when queuing a hover word for Anki */}
      <AnimatePresence>
        {queuedToast && (
          <motion.div
            className="conv-anki-toast"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ type: "spring", bounce: 0, duration: 0.24 }}
            role="status"
          >
            <Check size={14} strokeWidth={2.6} />
            <span>{queuedToast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Conversation History / Archive Modal */}
      <AnimatePresence>
        {archiveOpen && (
          <motion.div
            className="geo-browse-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setArchiveOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Conversation Archive"
              className="geo-browse-modal conv-archive-modal"
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="geo-browse-head">
                <div className="geo-panel-head">
                  <Archive size={17} style={{ color: "var(--accent)" }} />
                  <h2>Conversation Archive ({archive.length})</h2>
                </div>
                <button
                  type="button"
                  className="icon-btn pressable"
                  onClick={() => setArchiveOpen(false)}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {archive.length > 0 && (
                <div className="practice-deck-search">
                  <Search size={14} className="practice-deck-search-icon" />
                  <input
                    type="text"
                    value={archiveSearch}
                    onChange={(e) => setArchiveSearch(e.target.value)}
                    placeholder="Search past conversations…"
                  />
                </div>
              )}

              {(() => {
                const q = archiveSearch.trim().toLowerCase();
                const list = archive.filter((c) => {
                  if (!q) return true;
                  if (c.title.toLowerCase().includes(q)) return true;
                  return c.messages.some(
                    (m) =>
                      joinPartsZh(m.parts).toLowerCase().includes(q) ||
                      joinPartsEn(m.parts).toLowerCase().includes(q)
                  );
                });
                if (list.length === 0) {
                  return (
                    <div className="practice-deck-empty-filter">
                      {archive.length === 0
                        ? "Your conversations are automatically archived here once you start chatting."
                        : "No archived conversations match your search."}
                    </div>
                  );
                }
                return (
                  <div className="conv-archive-list">
                    {list.map((conv) => {
                      const isCurrent = conv.id === activeSessionId;
                      const lastMsg = conv.messages[conv.messages.length - 1];
                      const preview = lastMsg
                        ? joinPartsZh(lastMsg.parts) || joinPartsEn(lastMsg.parts)
                        : "";
                      return (
                        <div
                          key={conv.id}
                          className={`conv-archive-item${isCurrent ? " is-current" : ""}`}
                        >
                          <button
                            type="button"
                            className="conv-archive-main"
                            onClick={() => handleLoadArchived(conv)}
                          >
                            <div className="conv-archive-top">
                              <strong className="conv-archive-title">
                                {conv.title}
                              </strong>
                              {isCurrent && (
                                <span className="conv-archive-current-pill">
                                  Active
                                </span>
                              )}
                            </div>
                            {preview && (
                              <span className="conv-archive-preview">{preview}</span>
                            )}
                            <span className="conv-archive-meta">
                              {conv.messages.length}{" "}
                              {conv.messages.length === 1 ? "message" : "messages"} ·{" "}
                              {formatArchiveDate(conv.updatedAt)}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="practice-card-icon-btn is-danger pressable"
                            onClick={() => handleDeleteArchived(conv.id)}
                            title="Delete archived conversation"
                            aria-label={`Delete ${conv.title}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Partner Personality & System Prompt Modal */}
      <AnimatePresence>
        {partnerModalOpen && (
          <motion.div
            className="grammar-modal-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setPartnerModalOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Conversation Partner Settings"
              className="grammar-modal-window"
              style={{ maxWidth: 520 }}
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: "spring", bounce: 0, duration: 0.26 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="grammar-modal-header">
                <div className="settings-title-row">
                  <SlidersHorizontal size={16} style={{ color: "var(--accent)" }} />
                  <h2>Partner Settings</h2>
                </div>
                <button
                  type="button"
                  className="icon-btn pressable"
                  onClick={() => setPartnerModalOpen(false)}
                  aria-label="Close partner settings"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="grammar-modal-body" style={{ display: "flex", flexDirection: "column", gap: "0.95rem" }}>
                <div>
                  <span className="discover-section-label">Quick Presets</span>
                  <div className="discover-starters" style={{ marginTop: "0.35rem" }}>
                    {PERSONALITY_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        className={`sample-chip pressable${
                          partnerDraft.personality === p.value ? " active-chip" : ""
                        }`}
                        onClick={() =>
                          setPartnerDraft((prev) => ({ ...prev, personality: p.value }))
                        }
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="conv-field-label">
                  <span>Partner Personality / Tone</span>
                  <input
                    type="text"
                    className="field-input-sm"
                    value={partnerDraft.personality}
                    onChange={(e) =>
                      setPartnerDraft((prev) => ({ ...prev, personality: e.target.value }))
                    }
                    placeholder="e.g. Casual Shanghai friend who uses everyday slang"
                  />
                </label>

                <label className="conv-field-label">
                  <span>Custom System Prompt</span>
                  <textarea
                    className="conv-built-textarea"
                    rows={4}
                    value={partnerDraft.systemPrompt}
                    onChange={(e) =>
                      setPartnerDraft((prev) => ({
                        ...prev,
                        systemPrompt: e.target.value,
                      }))
                    }
                    placeholder="Optional roleplay, HSK level target, topics to focus on, or rules for how your partner should reply…"
                  />
                </label>
              </div>

              <div className="discover-footer">
                <button
                  type="button"
                  className="deck-reset-btn pressable"
                  onClick={() => setPartnerDraft({ personality: "", systemPrompt: "" })}
                >
                  Reset to default
                </button>
                <div className="draft-footer-right">
                  <button
                    type="button"
                    className="deck-save-btn pressable"
                    onClick={() => {
                      setPartner(partnerDraft);
                      setPartnerModalOpen(false);
                    }}
                  >
                    <Check size={14} strokeWidth={2.5} />
                    <span>Save Partner</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Preview linked HSK reference card */}
      <AnimatePresence>
        {inspectHskCard && (
          <GrammarDetailSheet
            point={inspectHskCard}
            starred={false}
            practiceEntry={practiceCards[inspectHskCard.id] || null}
            onUpdatePoint={(u) => {
              setHskMap((prev) => new Map(prev).set(u.id, u));
              setInspectHskCard(u);
            }}
            onToggleStar={() => {}}
            onTogglePractice={onTogglePractice}
            aiSettings={aiSettings}
            onClose={() => setInspectHskCard(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
