import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Compass,
  Download,
  Flame,
  GraduationCap,
  HelpCircle,
  Layers,
  Loader2,
  MapPin,
  Menu,
  MessageCircle,
  Network,
  Pencil,
  Plus,
  Settings,
  User as UserIcon,
  Wand2,
  X,
} from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  aiReviewCards,
  autofillWord,
  DEFAULT_DECK_NAME,
  exportApkg,
  organizeMindmapGraphApi,
  triggerGeoEarthquakeApi,
  type MindmapSynthesizeResponse,
} from "./api";
import { KuaiLogo } from "./components/KuaiLogo";
import { AccountModal } from "./components/AccountModal";
import { CardInspectorSheet } from "./components/CardInspectorSheet";
import { CardRow } from "./components/CardRow";
import { ChinaGeoGameWorkspace } from "./components/ChinaGeoGameWorkspace";
import { ConversationWorkspace } from "./components/ConversationWorkspace";
import { GrammarWorkspace } from "./components/GrammarWorkspace";
import { HowToUseModal } from "./components/HowToUseModal";
import { LearnWorkspace } from "./components/LearnWorkspace";
import { MyMindmapWorkspace } from "./components/MyMindmapWorkspace";
import { PracticeWorkspace } from "./components/PracticeWorkspace";
import { SettingsModal } from "./components/SettingsModal";
import {
  collectLocalSnapshot,
  getDisplayNameFromUser,
  getSupabaseClient,
  pullUserStateFromCloud,
  pushUserStateToCloud,
} from "./supabaseSync";
import { isFsrsCardDue, type FsrsRating } from "./fsrs";
import {
  loadMyMindmap,
  nextMindmapNodeId,
  saveMyMindmap,
  type MyMindmapNode,
  type MyMindmapState,
} from "./mindmapStore";
import {
  addGrammarToPractice,
  applyOptimizedFsrsWeights,
  countReviewedToday,
  loadPracticeDeck,
  recordFsrsReview,
  removeGrammarFromPractice,
  resetAllPracticeProgress,
  resetFsrsWeights,
  resetGrammarProgress,
  savePracticeDeck,
  setDailyPracticeLimit,
  setFsrsRetention,
  type PracticeDeckState,
} from "./practiceStore";
import type { AiSettings, CardDirection, VocabCard } from "./types";

type ActiveTab = "cards" | "conversation" | "mymap" | "grammar" | "practice" | "learn" | "game";

const CJK_RE = /[\u4e00-\u9fff]/;
const DECK_STORAGE_KEY = "kuai-vocab:deck-name";
const DIR_STORAGE_KEY = "kuai-vocab:card-direction";
const AI_STORAGE_KEY = "kuai-vocab:ai-settings";

const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: "deepseek",
  apiKey: "",
  model: "",
  baseUrl: "",
};

function loadSavedAiSettings(): AiSettings {
  try {
    const raw = window.localStorage.getItem(AI_STORAGE_KEY);
    if (!raw) return DEFAULT_AI_SETTINGS;
    const parsed = JSON.parse(raw);
    const prov = parsed?.provider;
    const validProv =
      prov === "deepseek" || prov === "openai" || prov === "gemini" || prov === "custom"
        ? prov
        : "deepseek";
    return {
      provider: validProv,
      apiKey: typeof parsed?.apiKey === "string" ? parsed.apiKey : "",
      model: typeof parsed?.model === "string" ? parsed.model : "",
      baseUrl: typeof parsed?.baseUrl === "string" ? parsed.baseUrl : "",
    };
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

const DIRECTION_OPTIONS: Array<{ value: CardDirection; label: string; title: string }> = [
  { value: "en-to-zh", label: "EN → 中文", title: "Front: English · Back: Chinese (default HSK format)" },
  { value: "zh-to-en", label: "中文 → EN", title: "Front: Chinese · Back: English" },
  { value: "both", label: "Both", title: "Generate both directions (2 cards per word)" },
];

function loadSavedDirection(): CardDirection {
  try {
    const saved = window.localStorage.getItem(DIR_STORAGE_KEY);
    if (saved === "en-to-zh" || saved === "zh-to-en" || saved === "both") {
      return saved;
    }
  } catch {
    // ignore
  }
  return "en-to-zh";
}

function loadSavedDeckName(): string {
  try {
    const saved = window.localStorage.getItem(DECK_STORAGE_KEY)?.trim();
    return saved || DEFAULT_DECK_NAME;
  } catch {
    return DEFAULT_DECK_NAME;
  }
}

function deckFilename(deckName: string): string {
  const safe = deckName.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return `${safe || "Chinese__02_Daily_Learned_Words"}.apkg`;
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createPlaceholderCard(
  word: string,
  sentence: string,
  origin?: string
): VocabCard {
  return {
    id: makeId(),
    status: "loading",
    inputWord: word,
    inputSentence: sentence,
    origin,
    Key: "",
    Simplified: "",
    Traditional: "",
    "Pinyin.1": "",
    "Pinyin.2": "",
    Meaning: "",
    "Part of speech": "",
    Audio: "",
    Homophone: "",
    Homograph: "",
    SentenceSimplified: "",
    SentenceTraditional: "",
    SentenceSimplifiedCloze: "",
    SentenceTraditionalCloze: "",
    "SentencePinyin.1": "",
    "SentencePinyin.2": "",
    SentenceMeaning: "",
    SentenceAudio: "",
    SentenceImage: "",
    audioFile: "",
    sentenceAudioFile: "",
    imageFile: "",
    candidateImages: [],
    imageQuery: "",
  };
}

function parseBatchLines(raw: string): Array<{ word: string; sentence: string }> {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      // Allow optional sentence after | or tab
      const sepMatch = line.match(/^(.+?)\s*(?:\||\t)\s*(.+)$/);
      if (sepMatch) {
        return { word: sepMatch[1].trim(), sentence: sepMatch[2].trim() };
      }
      return { word: line, sentence: "" };
    })
    .filter((item) => item.word.length > 0);
}

const SAMPLE_WORDS = [
  { label: "咖啡", word: "咖啡", sentence: "" },
  { label: "airport", word: "airport", sentence: "" },
  { label: "跑步", word: "跑步", sentence: "我每天早上在公园跑步。" },
];

export default function App() {
  const [initialGameCode, setInitialGameCode] = useState<string | null>(() => {
    try {
      const code = new URLSearchParams(window.location.search).get("game")?.trim();
      return code ? code.toUpperCase() : null;
    } catch {
      return null;
    }
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      return new URLSearchParams(window.location.search).get("game")?.trim()
        ? "game"
        : "cards";
    } catch {
      return "cards";
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingConvPrompt, setPendingConvPrompt] = useState<{ id: string; text: string } | null>(null);
  const [pendingAnkiItems, setPendingAnkiItems] = useState<
    Array<{ word: string; sentence: string; origin: string }>
  >(() => {
    try {
      const raw = window.localStorage.getItem("kuai-vocab:pending-anki-v1");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [word, setWord] = useState("");
  const [sentence, setSentence] = useState("");
  const [batchText, setBatchText] = useState("");
  const [cards, setCards] = useState<VocabCard[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [deckName, setDeckName] = useState<string>(loadSavedDeckName);
  const [direction, setDirection] = useState<CardDirection>(loadSavedDirection);
  const [deckDraft, setDeckDraft] = useState<string>(deckName);
  const [deckOpen, setDeckOpen] = useState(false);
  const deckPopoverRef = useRef<HTMLDivElement | null>(null);
  const deckInputRef = useRef<HTMLInputElement | null>(null);

  const [exportState, setExportState] = useState<"idle" | "exporting" | "done">("idle");
  const [exportError, setExportError] = useState("");

  const [aiSettings, setAiSettings] = useState<AiSettings>(loadSavedAiSettings);
  const [practiceDeck, setPracticeDeck] = useState<PracticeDeckState>(loadPracticeDeck);
  const [myMindmap, setMyMindmap] = useState<MyMindmapState>(loadMyMindmap);
  const [focusPracticeId, setFocusPracticeId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [supabaseReady, setSupabaseReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState<
    "idle" | "syncing" | "synced" | "error"
  >("idle");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const lastUploadedHashRef = useRef<string>("");
  const [activeGameSession, setActiveGameSession] = useState<{
    code: string;
    playerId: string;
    isHost: boolean;
    inMatch: boolean;
  } | null>(null);
  const [aiReviewing, setAiReviewing] = useState(false);
  const [aiNotice, setAiNotice] = useState<{ kind: "info" | "error"; text: string } | null>(
    null
  );
  const aiNoticeTimerRef = useRef<number | null>(null);

  const hasAiKey = aiSettings.apiKey.trim().length > 0;

  const [undoToast, setUndoToast] = useState<{
    card: VocabCard;
    index: number;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const wordInputRef = useRef<HTMLInputElement | null>(null);

  const readyCards = useMemo(
    () => cards.filter((c) => c.status === "ready"),
    [cards]
  );
  const loadingCount = useMemo(
    () => cards.filter((c) => c.status === "loading").length,
    [cards]
  );
  const selectedCard = useMemo(
    () => cards.find((c) => c.id === selectedId) || null,
    [cards, selectedId]
  );
  const batchEntries = useMemo(() => parseBatchLines(batchText), [batchText]);

  const detectedLang = useMemo(() => {
    const trimmed = word.trim();
    if (!trimmed) return null;
    return CJK_RE.test(trimmed) ? "zh" : "en";
  }, [word]);

  const deckParts = useMemo(
    () =>
      deckName
        .split("::")
        .map((s) => s.trim())
        .filter(Boolean),
    [deckName]
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(DECK_STORAGE_KEY, deckName);
    } catch {
      // Ignore storage failures in private browsing
    }
  }, [deckName]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DIR_STORAGE_KEY, direction);
    } catch {
      // Ignore storage failures in private browsing
    }
  }, [direction]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(aiSettings));
    } catch {
      // Ignore storage failures in private browsing
    }
  }, [aiSettings]);

  useEffect(() => {
    savePracticeDeck(practiceDeck);
  }, [practiceDeck]);

  useEffect(() => {
    saveMyMindmap(myMindmap);
  }, [myMindmap]);

  // Supabase Auth & Automatic Cloud Sync (FSRS, My Mindmap, Anki Deck, Play & Learn stats)
  const syncPushNow = useCallback(
    async (userOverride?: User | null) => {
      const targetUser = userOverride ?? authUser;
      if (!targetUser) return;
      const client = await getSupabaseClient();
      if (!client) return;
      const snapStr = JSON.stringify(collectLocalSnapshot());
      if (snapStr === lastUploadedHashRef.current && syncStatus === "synced") {
        return;
      }
      setSyncStatus("syncing");
      const res = await pushUserStateToCloud(client, targetUser);
      if (res.ok) {
        lastUploadedHashRef.current = snapStr;
        setSyncStatus("synced");
        if (res.updatedAt) setLastSyncedAt(res.updatedAt);
      } else {
        setSyncStatus("error");
      }
    },
    [authUser, syncStatus]
  );

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | null = null;

    const handleUserSession = async (
      client: NonNullable<Awaited<ReturnType<typeof getSupabaseClient>>>,
      user: User | null
    ) => {
      if (!mounted) return;
      setAuthUser(user);
      if (!user) {
        setSyncStatus("idle");
        setLastSyncedAt(null);
        lastUploadedHashRef.current = "";
        return;
      }
      setSyncStatus("syncing");
      const res = await pullUserStateFromCloud(client, user);
      if (!mounted) return;
      if (!res.error) {
        lastUploadedHashRef.current = JSON.stringify(collectLocalSnapshot());
        setSyncStatus("synced");
        if (res.updatedAt) setLastSyncedAt(res.updatedAt);
        if (res.hydrated) {
          setPracticeDeck(loadPracticeDeck());
          setMyMindmap(loadMyMindmap());
          setDeckName(loadSavedDeckName());
          setDirection(loadSavedDirection());
        }
      } else {
        setSyncStatus("error");
      }
    };

    void (async () => {
      const client = await getSupabaseClient();
      if (!mounted) return;
      if (!client) {
        setSupabaseReady(false);
        return;
      }
      setSupabaseReady(true);
      const { data } = await client.auth.getSession();
      await handleUserSession(client, data.session?.user ?? null);
      const { data: sub } = client.auth.onAuthStateChange((_ev, session) => {
        void handleUserSession(client, session?.user ?? null);
      });
      unsubscribe = () => sub.subscription.unsubscribe();
    })();

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  // Periodic & event-driven background cloud sync when signed in
  useEffect(() => {
    if (!authUser) return;
    let debounceTimer: number | null = null;

    const schedulePush = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void syncPushNow(authUser);
      }, 2000);
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        void syncPushNow(authUser);
      }
    };

    window.addEventListener("kuai:sync-dirty", schedulePush);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = window.setInterval(() => {
      const curHash = JSON.stringify(collectLocalSnapshot());
      if (curHash !== lastUploadedHashRef.current) {
        void syncPushNow(authUser);
      }
    }, 15000);

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener("kuai:sync-dirty", schedulePush);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
    };
  }, [authUser, syncPushNow]);

  const handleSignOut = async () => {
    const client = await getSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
    setAuthUser(null);
    setAccountOpen(false);
  };

  const handleGuideButtonClick = useCallback(() => {
    if (
      activeTab === "game" &&
      activeGameSession?.isHost &&
      activeGameSession.inMatch
    ) {
      void triggerGeoEarthquakeApi(
        activeGameSession.code,
        activeGameSession.playerId
      ).catch(() => {});
      return;
    }
    setGuideOpen(true);
  }, [activeTab, activeGameSession]);

  const handlePracticeNodeNow = useCallback((nodeId: number) => {
    setPracticeDeck((prev) => addGrammarToPractice(prev, nodeId));
    setFocusPracticeId(nodeId);
    setActiveTab("practice");
  }, []);

  const handleCreateMindmapNode = useCallback(
    async (synth: MindmapSynthesizeResponse, alsoAddToPractice: boolean) => {
      const now = new Date().toISOString();
      let createdId = 20001;
      let nextNodesSnapshot: MyMindmapNode[] = [];
      setMyMindmap((prev) => {
        createdId = nextMindmapNodeId(prev);
        const newNode: MyMindmapNode = {
          id: createdId,
          title: synth.title,
          pattern: synth.pattern,
          intent: synth.intent,
          summary: synth.summary,
          how_to_use: synth.how_to_use,
          examples: synth.examples,
          linked_grammar_ids: synth.linked_grammar_ids,
          group_id: prev.groups[0]?.id || "core-topics",
          createdAt: now,
          updatedAt: now,
        };
        nextNodesSnapshot = [...prev.nodes, newNode];
        const fallbackGroups =
          prev.groups.length > 0
            ? prev.groups
            : [
                {
                  id: "core-topics",
                  name: "My Topics",
                  description: "Your personal Chinese map.",
                  color: "#0071e3",
                },
              ];
        return {
          ...prev,
          nodes: nextNodesSnapshot,
          groups: fallbackGroups,
        };
      });

      if (alsoAddToPractice) {
        setPracticeDeck((prev) => addGrammarToPractice(prev, createdId));
      }

      if (aiSettings.apiKey.trim() && nextNodesSnapshot.length >= 1) {
        try {
          const res = await organizeMindmapGraphApi(
            nextNodesSnapshot.map((n) => ({
              id: n.id,
              title: n.title,
              pattern: n.pattern,
              intent: n.intent,
            })),
            aiSettings
          );
          setMyMindmap((prev) => ({
            ...prev,
            nodes: prev.nodes.map((n) => ({
              ...n,
              group_id:
                res.node_groups[String(n.id)] || res.groups[0]?.id || n.group_id,
            })),
            groups: res.groups,
            edges: res.edges,
          }));
        } catch {
          // keep fallback grouping if organizer call fails
        }
      }
    },
    [aiSettings]
  );

  const practiceDueCount = useMemo(() => {
    const now = new Date();
    const totalDue = Object.values(practiceDeck.cards).filter((e) =>
      isFsrsCardDue(e.fsrs, now)
    ).length;
    const remaining = Math.max(0, practiceDeck.dailyLimit - countReviewedToday(practiceDeck, now));
    return Math.min(totalDue, remaining);
  }, [practiceDeck]);

  const handleTogglePractice = useCallback((grammarId: number) => {
    setPracticeDeck((prev) =>
      prev.cards[grammarId]
        ? removeGrammarFromPractice(prev, grammarId)
        : addGrammarToPractice(prev, grammarId)
    );
  }, []);

  const handleSetDailyLimit = useCallback((limit: number) => {
    setPracticeDeck((prev) => setDailyPracticeLimit(prev, limit));
  }, []);

  const handleSetRetention = useCallback((retention: number) => {
    setPracticeDeck((prev) => setFsrsRetention(prev, retention));
  }, []);

  const handleApplyOptimizedWeights = useCallback(
    (weights: number[], reviewCount: number) => {
      setPracticeDeck((prev) =>
        applyOptimizedFsrsWeights(prev, weights, reviewCount)
      );
    },
    []
  );

  const handleResetFsrsWeights = useCallback(() => {
    setPracticeDeck((prev) => resetFsrsWeights(prev));
  }, []);

  const handleRatePracticeCard = useCallback(
    (grammarId: number, rating: FsrsRating) => {
      setPracticeDeck((prev) => recordFsrsReview(prev, grammarId, rating));
    },
    []
  );

  const handleAddPracticeCard = useCallback((grammarId: number) => {
    setPracticeDeck((prev) => addGrammarToPractice(prev, grammarId));
  }, []);

  const handleRemovePracticeCard = useCallback((grammarId: number) => {
    setPracticeDeck((prev) => removeGrammarFromPractice(prev, grammarId));
  }, []);

  const handleResetPracticeCard = useCallback((grammarId: number) => {
    setPracticeDeck((prev) => resetGrammarProgress(prev, grammarId));
  }, []);

  const handleResetAllPracticeProgress = useCallback(() => {
    setPracticeDeck((prev) => resetAllPracticeProgress(prev));
  }, []);

  useEffect(() => {
    if (!deckOpen) return;
    setDeckDraft(deckName);
    const focusTimer = window.setTimeout(() => deckInputRef.current?.select(), 40);
    const handlePointerDown = (e: PointerEvent) => {
      if (
        deckPopoverRef.current &&
        !deckPopoverRef.current.contains(e.target as Node)
      ) {
        setDeckOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDeckOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [deckOpen, deckName]);

  const handleSaveDeck = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = deckDraft
      .split("::")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("::");
    setDeckName(cleaned || DEFAULT_DECK_NAME);
    setDeckOpen(false);
  };

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      if (aiNoticeTimerRef.current) window.clearTimeout(aiNoticeTimerRef.current);
    };
  }, []);

  const runAutofillForCard = useCallback(
    async (cardId: string, w: string, s: string) => {
      try {
        const enriched = await autofillWord(w, s);
        setCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? {
                  ...c,
                  ...enriched,
                  status: "ready",
                  error: undefined,
                }
              : c
          )
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not autofill this word.";
        setCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? { ...c, status: "error", error: message }
              : c
          )
        );
      }
    },
    []
  );

  const enqueueWords = useCallback(
    (items: Array<{ word: string; sentence: string; origin?: string }>) => {
      if (items.length === 0) return;
      const placeholders = items.map((it) =>
        createPlaceholderCard(it.word, it.sentence, it.origin)
      );
      setCards((prev) => [...placeholders, ...prev]);

      // Run autofills with polite concurrency (up to 3 in parallel)
      const queue = placeholders.map((p, idx) => ({
        id: p.id,
        word: items[idx].word,
        sentence: items[idx].sentence,
      }));
      let cursor = 0;
      const worker = async () => {
        while (cursor < queue.length) {
          const current = queue[cursor++];
          await runAutofillForCard(current.id, current.word, current.sentence);
        }
      };
      const concurrency = Math.min(3, queue.length);
      for (let i = 0; i < concurrency; i++) {
        void worker();
      }
    },
    [runAutofillForCard]
  );

  // Persist deferred Anki items across refreshes
  useEffect(() => {
    try {
      window.localStorage.setItem(
        "kuai-vocab:pending-anki-v1",
        JSON.stringify(pendingAnkiItems)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [pendingAnkiItems]);

  // Queue a word from Conversation Mode (or elsewhere) WITHOUT switching tabs or loading yet
  const handleQueueAnkiCard = useCallback(
    (rawWord: string, rawSentence: string, origin: string) => {
      const cleanWord = rawWord.trim();
      if (!cleanWord) return;
      const cleanSentence = rawSentence.trim();
      setPendingAnkiItems((prev) => {
        if (prev.some((it) => it.word === cleanWord)) return prev;
        return [...prev, { word: cleanWord, sentence: cleanSentence, origin }];
      });
    },
    []
  );

  // Flush deferred Anki items into the Card Creator ONLY when the user opens the Anki Card Creator tab
  useEffect(() => {
    if (activeTab !== "cards" || pendingAnkiItems.length === 0) return;
    const toLoad = pendingAnkiItems;
    setPendingAnkiItems([]);
    enqueueWords(toLoad);
  }, [activeTab, pendingAnkiItems, enqueueWords]);

  const queuedAnkiWords = useMemo(() => {
    const s = new Set<string>();
    for (const it of pendingAnkiItems) s.add(it.word);
    for (const c of cards) {
      if (c.inputWord) s.add(c.inputWord);
      if (c.Simplified) s.add(c.Simplified);
    }
    return s;
  }, [pendingAnkiItems, cards]);

  const handleSingleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const w = word.trim();
    if (!w) return;
    enqueueWords([{ word: w, sentence: sentence.trim() }]);
    setWord("");
    setSentence("");
    wordInputRef.current?.focus();
  };

  const handleBatchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (batchEntries.length === 0) return;
    enqueueWords(batchEntries);
    setBatchText("");
  };

  const handleRemoveCard = (id: string) => {
    const idx = cards.findIndex((c) => c.id === id);
    if (idx === -1) return;
    const removed = cards[idx];
    setCards((prev) => prev.filter((c) => c.id !== id));
    if (selectedId === id) setSelectedId(null);

    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoToast({ card: removed, index: idx });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
    }, 6000);
  };

  const handleUndoRemove = () => {
    if (!undoToast) return;
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setCards((prev) => {
      const next = [...prev];
      next.splice(Math.min(undoToast.index, next.length), 0, undoToast.card);
      return next;
    });
    setUndoToast(null);
  };

  const handleRetryCard = (id: string) => {
    const target = cards.find((c) => c.id === id);
    if (!target) return;
    setCards((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, status: "loading", error: undefined } : c
      )
    );
    void runAutofillForCard(id, target.inputWord, target.inputSentence);
  };

  const handleUpdateCard = (updated: VocabCard) => {
    setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleExport = async () => {
    if (readyCards.length === 0 || exportState === "exporting") return;
    setExportState("exporting");
    setExportError("");
    try {
      // Export in the chronological order the user added them (strip UI-only `origin` metadata)
      const ordered = [...readyCards].reverse().map(({ origin: _origin, ...rest }) => rest);
      const blob = await exportApkg(ordered, deckName, direction);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = deckFilename(deckName);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportState("done");
      window.setTimeout(() => setExportState("idle"), 2400);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed");
      setExportState("idle");
    }
  };

  const handleAiReview = async () => {
    if (!hasAiKey || readyCards.length === 0 || aiReviewing) return;
    setAiReviewing(true);
    setAiNotice(null);
    if (aiNoticeTimerRef.current) window.clearTimeout(aiNoticeTimerRef.current);
    try {
      const results = await aiReviewCards(readyCards, aiSettings);
      const fixMap = new Map(
        results.filter((r) => r.changed).map((r) => [r.id, r])
      );
      if (fixMap.size > 0) {
        setCards((prev) =>
          prev.map((c) => {
            const fix = fixMap.get(c.id);
            if (!fix) return c;
            return {
              ...c,
              ...fix.updates,
              aiFixedReason: fix.reason || "Improved by AI review",
            };
          })
        );
        setAiNotice({
          kind: "info",
          text: `AI checked ${readyCards.length} ${
            readyCards.length === 1 ? "card" : "cards"
          } · fixed ${fixMap.size}`,
        });
      } else {
        setAiNotice({
          kind: "info",
          text: `AI checked ${readyCards.length} ${
            readyCards.length === 1 ? "card" : "cards"
          } · all look good, no fixes needed`,
        });
      }
      aiNoticeTimerRef.current = window.setTimeout(() => setAiNotice(null), 6500);
    } catch (err) {
      setAiNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "AI review failed",
      });
    } finally {
      setAiReviewing(false);
    }
  };

  return (
    <div className="app-shell">
      {/* Translucent Structural Sidebar (§12 Materials & §16 Wayfinding) */}
      <aside className="app-sidebar" aria-label="Workspace navigation">
        <div className="sidebar-brand">
          <span className="sidebar-logo-mark">
            <KuaiLogo size={34} />
          </span>
          <div>
            <div className="sidebar-brand-title">Kuai Vocab</div>
            <div className="sidebar-brand-sub">HSK Study Studio</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "cards" ? " active" : ""}`}
            onClick={() => setActiveTab("cards")}
          >
            <Layers size={16} strokeWidth={2} />
            <span>Anki Card Creator</span>
            {cards.length + pendingAnkiItems.length > 0 && (
              <span className="sidebar-badge">
                {cards.length + pendingAnkiItems.length}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "conversation" ? " active" : ""}`}
            onClick={() => setActiveTab("conversation")}
          >
            <MessageCircle size={16} strokeWidth={2} />
            <span>Conversation Mode</span>
          </button>

          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "mymap" ? " active" : ""}`}
            onClick={() => setActiveTab("mymap")}
          >
            <Compass size={16} strokeWidth={2} />
            <span>My Mindmap</span>
          </button>

          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "grammar" ? " active" : ""}`}
            onClick={() => setActiveTab("grammar")}
          >
            <Network size={16} strokeWidth={2} />
            <span>HSK Grammar</span>
          </button>

          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "practice" ? " active" : ""}`}
            onClick={() => setActiveTab("practice")}
          >
            <Flame size={16} strokeWidth={2} />
            <span>Practice Mode</span>
            {practiceDueCount > 0 && (
              <span className="sidebar-badge">{practiceDueCount}</span>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "learn" ? " active" : ""}`}
            onClick={() => setActiveTab("learn")}
          >
            <GraduationCap size={16} strokeWidth={2} />
            <span>Learn China</span>
            <span className="sidebar-badge sidebar-badge-beta">Beta</span>
          </button>

          <button
            type="button"
            className={`sidebar-item pressable${activeTab === "game" ? " active" : ""}`}
            onClick={() => setActiveTab("game")}
          >
            <MapPin size={16} strokeWidth={2} />
            <span>Play &amp; Learn</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-settings-row pressable"
            onClick={() => setAccountOpen(true)}
          >
            <UserIcon size={15} strokeWidth={2} />
            <span>
              {authUser ? getDisplayNameFromUser(authUser) : "Sign In"}
            </span>
            {authUser && <span className="sidebar-dot-live" />}
          </button>
          <button
            type="button"
            className="sidebar-settings-row pressable"
            onClick={handleGuideButtonClick}
          >
            <HelpCircle size={15} strokeWidth={2} />
            <span>How to use the app</span>
          </button>
          <button
            type="button"
            className="sidebar-settings-row pressable"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={15} strokeWidth={2} />
            <span>AI Settings</span>
            {hasAiKey && <span className="sidebar-dot-live" />}
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      <AnimatePresence>
        {mobileNavOpen && (
          <motion.div
            className="mobile-nav-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setMobileNavOpen(false)}
          >
            <motion.aside
              className="mobile-nav-drawer"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mobile-nav-top">
                <div className="sidebar-brand">
                  <span className="sidebar-logo-mark">
                    <KuaiLogo size={34} />
                  </span>
                  <div>
                    <div className="sidebar-brand-title">Kuai Vocab</div>
                    <div className="sidebar-brand-sub">HSK Study Studio</div>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn pressable"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation"
                >
                  <X size={18} />
                </button>
              </div>
              <nav className="sidebar-nav">
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "cards" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("cards");
                    setMobileNavOpen(false);
                  }}
                >
                  <Layers size={16} strokeWidth={2} />
                  <span>Anki Card Creator</span>
                  {cards.length + pendingAnkiItems.length > 0 && (
                    <span className="sidebar-badge">
                      {cards.length + pendingAnkiItems.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "conversation" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("conversation");
                    setMobileNavOpen(false);
                  }}
                >
                  <MessageCircle size={16} strokeWidth={2} />
                  <span>Conversation Mode</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "mymap" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("mymap");
                    setMobileNavOpen(false);
                  }}
                >
                  <Compass size={16} strokeWidth={2} />
                  <span>My Mindmap</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "grammar" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("grammar");
                    setMobileNavOpen(false);
                  }}
                >
                  <Network size={16} strokeWidth={2} />
                  <span>HSK Grammar</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "practice" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("practice");
                    setMobileNavOpen(false);
                  }}
                >
                  <Flame size={16} strokeWidth={2} />
                  <span>Practice Mode</span>
                  {practiceDueCount > 0 && (
                    <span className="sidebar-badge">{practiceDueCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "learn" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("learn");
                    setMobileNavOpen(false);
                  }}
                >
                  <GraduationCap size={16} strokeWidth={2} />
                  <span>Learn China</span>
                  <span className="sidebar-badge sidebar-badge-beta">Beta</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item pressable${activeTab === "game" ? " active" : ""}`}
                  onClick={() => {
                    setActiveTab("game");
                    setMobileNavOpen(false);
                  }}
                >
                  <MapPin size={16} strokeWidth={2} />
                  <span>Play &amp; Learn</span>
                </button>
              </nav>
              <div className="sidebar-footer">
                <button
                  type="button"
                  className="sidebar-settings-row pressable"
                  onClick={() => {
                    setMobileNavOpen(false);
                    setAccountOpen(true);
                  }}
                >
                  <UserIcon size={15} strokeWidth={2} />
                  <span>
                    {authUser ? getDisplayNameFromUser(authUser) : "Sign In"}
                  </span>
                  {authUser && <span className="sidebar-dot-live" />}
                </button>
                <button
                  type="button"
                  className="sidebar-settings-row pressable"
                  onClick={() => {
                    setMobileNavOpen(false);
                    handleGuideButtonClick();
                  }}
                >
                  <HelpCircle size={15} strokeWidth={2} />
                  <span>How to use the app</span>
                </button>
                <button
                  type="button"
                  className="sidebar-settings-row pressable"
                  onClick={() => {
                    setMobileNavOpen(false);
                    setSettingsOpen(true);
                  }}
                >
                  <Settings size={15} strokeWidth={2} />
                  <span>AI Settings</span>
                  {hasAiKey && <span className="sidebar-dot-live" />}
                </button>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="app-content">
      {/* Translucent Floating Header (§12 Materials & depth) */}
      <header className="floating-header">
        <div className={`header-inner${activeTab === "grammar" || activeTab === "mymap" || activeTab === "learn" || activeTab === "game" ? " wide" : ""}`}>
          <div className="header-left">
            <button
              type="button"
              className="mobile-menu-btn pressable"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>

          {activeTab === "cards" ? (
          <div className="deck-crumb" ref={deckPopoverRef}>
            <button
              type="button"
              className="deck-badge pressable"
              onClick={() => setDeckOpen((v) => !v)}
              aria-expanded={deckOpen}
              aria-haspopup="dialog"
              title={`Anki import destination: ${deckName} (click to change)`}
            >
              <span className="deck-dot" />
              {deckParts.map((part, i) => (
                <Fragment key={`${part}-${i}`}>
                  {i > 0 && <ChevronRight size={13} style={{ opacity: 0.45, flexShrink: 0 }} />}
                  {i === deckParts.length - 1 ? <strong>{part}</strong> : <span>{part}</span>}
                </Fragment>
              ))}
              <Pencil size={12} className="deck-edit-icon" />
            </button>

            <AnimatePresence>
              {deckOpen && (
                <motion.div
                  role="dialog"
                  aria-label="Anki destination deck"
                  className="deck-popover"
                  initial={{ opacity: 0, scale: 0.94, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: -4 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.24 }}
                >
                  <p className="deck-popover-title">Anki Import Destination</p>
                  <p className="deck-popover-hint">
                    Use <code>::</code> to nest subdecks inside Anki.
                  </p>
                  <form onSubmit={handleSaveDeck}>
                    <input
                      ref={deckInputRef}
                      type="text"
                      className="field-input-sm"
                      value={deckDraft}
                      onChange={(e) => setDeckDraft(e.target.value)}
                      placeholder={DEFAULT_DECK_NAME}
                      aria-label="Destination deck path"
                    />
                    <div className="deck-popover-actions">
                      <button
                        type="button"
                        className="deck-reset-btn pressable"
                        disabled={deckName === DEFAULT_DECK_NAME && deckDraft === DEFAULT_DECK_NAME}
                        onClick={() => {
                          setDeckName(DEFAULT_DECK_NAME);
                          setDeckDraft(DEFAULT_DECK_NAME);
                          setDeckOpen(false);
                        }}
                      >
                        Reset to default
                      </button>
                      <button type="submit" className="deck-save-btn pressable">
                        Save
                      </button>
                    </div>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          ) : activeTab === "conversation" ? (
            <div className="grammar-header-crumb">
              <span className="deck-dot" />
              <span>Bilingual Chat</span>
              <ChevronRight size={13} style={{ opacity: 0.45 }} />
              <strong>Conversation Mode</strong>
            </div>
          ) : activeTab === "mymap" ? (
            <div className="grammar-header-crumb">
              <span className="deck-dot" />
              <span>Personal Knowledge</span>
              <ChevronRight size={13} style={{ opacity: 0.45 }} />
              <strong>My Mindmap</strong>
            </div>
          ) : activeTab === "grammar" ? (
            <div className="grammar-header-crumb">
              <span className="deck-dot" />
              <span>HSK 3.0 (2025)</span>
              <ChevronRight size={13} style={{ opacity: 0.45 }} />
              <strong>Grammar Reference</strong>
            </div>
          ) : activeTab === "learn" ? (
            <div className="grammar-header-crumb">
              <span className="deck-dot" />
              <span>Atlas &amp; Timeline</span>
              <ChevronRight size={13} style={{ opacity: 0.45 }} />
              <strong>Learn China</strong>
              <span className="sidebar-badge sidebar-badge-beta">Beta</span>
            </div>
          ) : activeTab === "game" ? (
            <div className="grammar-header-crumb">
              <span className="deck-dot" />
              <span>Multiplayer</span>
              <ChevronRight size={13} style={{ opacity: 0.45 }} />
              <strong>Play &amp; Learn</strong>
            </div>
          ) : (
            <div className="grammar-header-crumb">
              <span className="deck-dot" />
              <span>Practice Mode</span>
              <ChevronRight size={13} style={{ opacity: 0.45 }} />
              <strong>Grammar Practice</strong>
            </div>
          )}
          </div>

          <div className="header-right">
            {activeTab === "cards" && (
            <button
              type="button"
              className={`export-btn pressable${exportState === "done" ? " success" : ""}`}
              onClick={handleExport}
              disabled={readyCards.length === 0 || exportState === "exporting"}
            >
              {exportState === "exporting" ? (
                <>
                  <Loader2 size={15} className="spin" />
                  <span>Packaging…</span>
                </>
              ) : exportState === "done" ? (
                <>
                  <Check size={15} strokeWidth={2.5} />
                  <span>Exported .apkg</span>
                </>
              ) : (
                <>
                  <Download size={15} strokeWidth={2.2} />
                  <span>
                    {readyCards.length === 0
                      ? "Export .apkg"
                      : (() => {
                          const totalCards =
                            direction === "both"
                              ? readyCards.length * 2
                              : readyCards.length;
                          return `Export ${totalCards} ${
                            totalCards === 1 ? "Card" : "Cards"
                          }`;
                        })()}
                  </span>
                </>
              )}
            </button>
            )}
          </div>
        </div>
      </header>

      {activeTab === "game" ? (
        <main className="workspace-stage wide">
          <ChinaGeoGameWorkspace
            aiSettings={aiSettings}
            initialRoomCode={initialGameCode}
            profileDisplayName={authUser ? getDisplayNameFromUser(authUser) : ""}
            onClearInitialRoomCode={() => setInitialGameCode(null)}
            onActiveSessionChange={setActiveGameSession}
          />
        </main>
      ) : activeTab === "learn" ? (
        <main className="workspace-stage wide">
          <LearnWorkspace
            onTalkWithAi={(promptText) => {
              setPendingConvPrompt({
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                text: promptText,
              });
              setActiveTab("conversation");
            }}
            onQueueAnkiCard={handleQueueAnkiCard}
            queuedAnkiWords={queuedAnkiWords}
          />
        </main>
      ) : activeTab === "conversation" ? (
        <ConversationWorkspace
          mindmap={myMindmap}
          practiceCards={practiceDeck.cards}
          aiSettings={aiSettings}
          onCreateMindmapNode={handleCreateMindmapNode}
          onTogglePractice={handleTogglePractice}
          onOpenSettings={() => setSettingsOpen(true)}
          initialPrompt={pendingConvPrompt}
          onConsumeInitialPrompt={() => setPendingConvPrompt(null)}
          onQueueAnkiCard={handleQueueAnkiCard}
          queuedAnkiWords={queuedAnkiWords}
        />
      ) : activeTab === "mymap" ? (
        <main className="workspace-stage wide">
          <MyMindmapWorkspace
            mindmap={myMindmap}
            practiceCards={practiceDeck.cards}
            aiSettings={aiSettings}
            onChangeMindmap={setMyMindmap}
            onTogglePractice={handleTogglePractice}
            onPracticeNodeNow={handlePracticeNodeNow}
            onOpenConversation={() => setActiveTab("conversation")}
          />
        </main>
      ) : activeTab === "grammar" ? (
        <main className="workspace-stage wide">
          <GrammarWorkspace
            aiSettings={aiSettings}
            practiceCards={practiceDeck.cards}
            onTogglePractice={handleTogglePractice}
          />
        </main>
      ) : activeTab === "practice" ? (
        <main className="workspace-stage">
          <PracticeWorkspace
            deckState={practiceDeck}
            myMindmap={myMindmap}
            focusCardId={focusPracticeId}
            onClearFocusCard={() => setFocusPracticeId(null)}
            aiSettings={aiSettings}
            onRateCard={handleRatePracticeCard}
            onAddCard={handleAddPracticeCard}
            onRemoveCard={handleRemovePracticeCard}
            onResetCard={handleResetPracticeCard}
            onResetAllProgress={handleResetAllPracticeProgress}
            onSetDailyLimit={handleSetDailyLimit}
            onSetRetention={handleSetRetention}
            onApplyOptimizedWeights={handleApplyOptimizedWeights}
            onResetFsrsWeights={handleResetFsrsWeights}
            onImportDeck={setPracticeDeck}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </main>
      ) : (
      /* Main Workspace Stage — subtly scales back when Inspector sheet is open (§12) */
      <motion.main
        className="workspace-stage"
        animate={{
          scale: selectedCard ? 0.985 : 1,
          opacity: selectedCard ? 0.9 : 1,
        }}
        transition={{ type: "spring", bounce: 0, duration: 0.36 }}
      >
        <div className="hero-heading">
          <h1 className="hero-title">Daily Chinese Cards</h1>
          <p className="hero-subtitle">
            Enter a Chinese or English word. Pinyin, definition, example sentence,
            Mandarin audio, and photo autofill into your HSK Anki template.
          </p>
        </div>

        {/* Composer */}
        <section className="composer-card" aria-label="Add vocabulary">
          <div className="composer-top-row">
            <div className="mode-segmented" role="tablist" aria-label="Input mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "single"}
                className={`mode-tab${mode === "single" ? " active" : ""}`}
                onClick={() => setMode("single")}
              >
                {mode === "single" && (
                  <motion.span
                    layoutId="composer-mode-pill"
                    className="mode-pill-bg"
                    transition={{ type: "spring", bounce: 0, duration: 0.32 }}
                  />
                )}
                Single Word
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "batch"}
                className={`mode-tab${mode === "batch" ? " active" : ""}`}
                onClick={() => setMode("batch")}
              >
                {mode === "batch" && (
                  <motion.span
                    layoutId="composer-mode-pill"
                    className="mode-pill-bg"
                    transition={{ type: "spring", bounce: 0, duration: 0.32 }}
                  />
                )}
                Add Multiple
              </button>
            </div>

            {mode === "single" && detectedLang && (
              <motion.span
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ type: "spring", bounce: 0, duration: 0.24 }}
                className={`lang-indicator ${detectedLang}`}
              >
                {detectedLang === "zh" ? "中文 → EN" : "EN → 中文"}
              </motion.span>
            )}
          </div>

          {mode === "single" ? (
            <form onSubmit={handleSingleSubmit} className="input-stack">
              <div className="field-group">
                <label className="field-label" htmlFor="word-input">
                  <span>Word</span>
                  <span className="field-label-opt">Chinese or English</span>
                </label>
                <input
                  id="word-input"
                  ref={wordInputRef}
                  type="text"
                  className="text-input word-input-primary"
                  placeholder="e.g. 咖啡, airport, 不好意思…"
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  autoComplete="off"
                  autoFocus
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="sentence-input">
                  <span>Example sentence</span>
                  <span className="field-label-opt">
                    Optional — auto-filled if blank
                  </span>
                </label>
                <input
                  id="sentence-input"
                  type="text"
                  className="text-input"
                  placeholder="e.g. 我每天早上喝一杯咖啡。"
                  value={sentence}
                  onChange={(e) => setSentence(e.target.value)}
                  autoComplete="off"
                />
              </div>

              <div className="composer-footer">
                <span className="composer-hint">
                  Press <kbd>Enter</kbd> to queue and keep adding
                </span>
                <button
                  type="submit"
                  className="add-btn pressable"
                  disabled={!word.trim()}
                >
                  <Plus size={16} strokeWidth={2.4} />
                  <span>Add Card</span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleBatchSubmit} className="input-stack">
              <div className="field-group">
                <label className="field-label" htmlFor="batch-input">
                  <span>One word per line</span>
                  <span className="field-label-opt">
                    Optional sentence after |
                  </span>
                </label>
                <textarea
                  id="batch-input"
                  className="text-area"
                  placeholder={
                    "咖啡\nairport\n跑步 | 我每天早上在公园跑步。"
                  }
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value)}
                />
              </div>

              <div className="composer-footer">
                <span className="composer-hint">
                  Mix Chinese and English freely — each line becomes one card
                </span>
                <button
                  type="submit"
                  className="add-btn pressable"
                  disabled={batchEntries.length === 0}
                >
                  <Plus size={16} strokeWidth={2.4} />
                  <span>
                    {batchEntries.length === 0
                      ? "Add Cards"
                      : `Add ${batchEntries.length} ${
                          batchEntries.length === 1 ? "Card" : "Cards"
                        }`}
                  </span>
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Sleek Apple-style companion link for the full HSK 3.0 Anki deck */}
        <a
          href="https://ankiweb.net/shared/info/1145295418"
          target="_blank"
          rel="noopener noreferrer"
          className="hsk-deck-callout pressable"
        >
          <span className="hsk-deck-callout-icon" aria-hidden="true">
            <Layers size={17} strokeWidth={2} />
          </span>
          <span className="hsk-deck-callout-body">
            <span className="hsk-deck-callout-title">
              Full HSK 3.0 Anki Decks
            </span>
            <span className="hsk-deck-callout-sub">
              Download the complete HSK 3.0 shared deck on AnkiWeb — cards exported here match its exact note type.
            </span>
          </span>
          <span className="hsk-deck-callout-cta">
            <span>AnkiWeb</span>
            <ArrowUpRight size={14} strokeWidth={2.2} className="hsk-deck-callout-arrow" />
          </span>
        </a>

        {exportError && (
          <div
            role="alert"
            style={{
              marginBottom: "1rem",
              padding: "0.75rem 1rem",
              borderRadius: 12,
              background: "var(--danger-soft)",
              color: "var(--danger)",
              fontSize: "0.875rem",
              fontWeight: 500,
            }}
          >
            {exportError}
          </div>
        )}

        {/* Queued Cards */}
        <section aria-label="Queued cards">
          <div className="queue-header">
            <h2 className="queue-title">
              Deck Queue · {cards.length}
              {loadingCount > 0 ? ` (${loadingCount} autofilling…)` : ""}
            </h2>
            <div className="queue-header-right">
              {hasAiKey && readyCards.length > 0 && (
                <button
                  type="button"
                  className="ai-wand-btn pressable"
                  onClick={handleAiReview}
                  disabled={aiReviewing}
                  title="Review all queued cards with AI and fix only the ones with errors or awkward sentences"
                >
                  {aiReviewing ? (
                    <>
                      <Loader2 size={14} className="spin" />
                      <span>Checking…</span>
                    </>
                  ) : (
                    <>
                      <Wand2 size={14} strokeWidth={2.2} />
                      <span>AI Fix</span>
                    </>
                  )}
                </button>
              )}
              <div
                className="dir-segmented"
                role="radiogroup"
                aria-label="Card direction"
              >
                {DIRECTION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={direction === opt.value}
                    title={opt.title}
                    className={`dir-tab${direction === opt.value ? " active" : ""}`}
                    onClick={() => setDirection(opt.value)}
                  >
                    {direction === opt.value && (
                      <motion.span
                        layoutId="card-direction-pill"
                        className="mode-pill-bg"
                        transition={{ type: "spring", bounce: 0, duration: 0.3 }}
                      />
                    )}
                    {opt.label}
                  </button>
                ))}
              </div>
              {cards.length > 0 && (
                <button
                  type="button"
                  className="clear-btn pressable"
                  onClick={() => {
                    setCards([]);
                    setSelectedId(null);
                  }}
                >
                  Clear all
                </button>
              )}
            </div>
          </div>

          {aiNotice && (
            <div
              role="status"
              className={`ai-notice${aiNotice.kind === "error" ? " error" : ""}`}
            >
              <span>{aiNotice.text}</span>
              <button
                type="button"
                className="ai-notice-close"
                onClick={() => setAiNotice(null)}
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          )}

          {cards.length === 0 ? (
            <div className="empty-state">
              <Layers size={28} strokeWidth={1.6} style={{ opacity: 0.45 }} />
              <p className="empty-state-title">No cards queued yet</p>
              <p className="empty-state-desc">
                Add one or more words above, inspect any card to tweak its photo or
                sentence, then export to Anki.
              </p>
              <div className="sample-chips">
                {SAMPLE_WORDS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className="sample-chip pressable"
                    onClick={() =>
                      enqueueWords([{ word: s.word, sentence: s.sentence }])
                    }
                  >
                    + Try “{s.label}”
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="card-list">
              <AnimatePresence initial={false}>
                {cards.map((card) => (
                  <CardRow
                    key={card.id}
                    card={card}
                    onInspect={(c) => setSelectedId(c.id)}
                    onRemove={handleRemoveCard}
                    onRetry={handleRetryCard}
                  />
                ))}
              </AnimatePresence>
            </div>
          )}
        </section>
      </motion.main>
      )}
      </div>

      {/* Interactive How-to-Use Guide Modal */}
      <AnimatePresence>
        {guideOpen && (
          <HowToUseModal
            onNavigate={(target) => {
              if (target === "settings") setSettingsOpen(true);
              else if (target === "account") setAccountOpen(true);
              else setActiveTab(target);
            }}
            onClose={() => setGuideOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* Settings Modal */}
      <AnimatePresence>
        {settingsOpen && (
          <SettingsModal
            settings={aiSettings}
            onSave={setAiSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* Gesture-driven Inspector Sheet */}
      <AnimatePresence>
        {selectedCard && (
          <CardInspectorSheet
            card={selectedCard}
            direction={direction}
            aiSettings={aiSettings}
            onUpdate={handleUpdateCard}
            onClose={() => setSelectedId(null)}
          />
        )}
      </AnimatePresence>

      <AccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        user={authUser}
        supabaseReady={supabaseReady}
        syncStatus={syncStatus}
        lastSyncedAt={lastSyncedAt}
        onSyncNow={() => syncPushNow(authUser)}
        onSignOut={handleSignOut}
      />

      {/* Forgiving Undo Toast (§16 Principle #2 Agency) */}
      <div className="toast-container" aria-live="polite">
        <AnimatePresence>
          {undoToast && (
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.96 }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
              className="toast-pill"
            >
              <span>
                Removed{" "}
                <strong>
                  {undoToast.card.Simplified || undoToast.card.inputWord}
                </strong>
              </span>
              <button
                type="button"
                className="toast-undo pressable"
                onClick={handleUndoRemove}
              >
                Undo
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
