import type {
  AiSettings,
  AutofillResponse,
  CardDirection,
  GrammarPoint,
  GrammarSummary,
  VocabCard,
} from "./types";

export const DEFAULT_DECK_NAME = "Chinese::02_Daily Learned Words";

export function mediaUrl(filename: string): string {
  if (!filename) return "";
  return `/api/media/${encodeURIComponent(filename)}`;
}

export async function autofillWord(
  word: string,
  exampleSentence: string = ""
): Promise<AutofillResponse> {
  const res = await fetch("/api/autofill", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      word,
      example_sentence: exampleSentence,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Autofill failed (${res.status})`);
  }
  return res.json();
}

export async function regenerateAudio(
  text: string,
  kind: "word" | "sentence"
): Promise<{ filename: string; field: string }> {
  const res = await fetch("/api/regenerate-audio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, kind }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Audio generation failed");
  }
  return res.json();
}

export async function recomputeSentence(
  sentenceSimplified: string,
  wordSimplified: string,
  wordTraditional: string
): Promise<{
  SentenceSimplified: string;
  SentenceTraditional: string;
  SentenceSimplifiedCloze: string;
  SentenceTraditionalCloze: string;
  "SentencePinyin.1": string;
  "SentencePinyin.2": string;
  rawSentence: string;
}> {
  const res = await fetch("/api/recompute-sentence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sentence_simplified: sentenceSimplified,
      word_simplified: wordSimplified,
      word_traditional: wordTraditional,
    }),
  });
  if (!res.ok) {
    throw new Error("Could not recompute sentence fields");
  }
  return res.json();
}

export async function searchImages(
  query: string,
  limit = 6
): Promise<{ images: string[]; imageUrls: Record<string, string> }> {
  const res = await fetch("/api/search-images", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit }),
  });
  if (!res.ok) throw new Error("Image search failed");
  const data = await res.json();
  return { images: data.images || [], imageUrls: data.imageUrls || {} };
}

export async function uploadImage(
  file: File
): Promise<{ filename: string; field: string; dataUrl?: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/upload-image", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Image upload failed");
  }
  return res.json();
}

export interface AiReviewResultItem {
  id: string;
  changed: boolean;
  reason: string;
  updates: Partial<VocabCard>;
}

export async function aiReviewCards(
  cards: VocabCard[],
  settings: AiSettings
): Promise<AiReviewResultItem[]> {
  const res = await fetch("/api/ai-review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      cards,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `AI review failed (${res.status})`);
  }
  const data = await res.json();
  return data.results || [];
}

export async function aiAdjustCard(
  card: VocabCard,
  instruction: string,
  settings: AiSettings
): Promise<{ updates: Partial<VocabCard>; summary: string }> {
  const res = await fetch("/api/ai-adjust-card", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      instruction,
      card,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `AI adjust failed (${res.status})`);
  }
  return res.json();
}

export async function aiAdjustGrammarPoint(
  point: GrammarPoint,
  instruction: string,
  settings: AiSettings,
  customPoints: GrammarPoint[] = []
): Promise<{ point: GrammarPoint; also_updated?: GrammarPoint[]; summary: string }> {
  const res = await fetch("/api/ai-adjust-grammar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      instruction,
      point,
      custom_points: customPoints,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `AI adjust failed (${res.status})`);
  }
  return res.json();
}

export async function exportApkg(
  cards: VocabCard[],
  deckName: string = DEFAULT_DECK_NAME,
  direction: CardDirection = "en-to-zh"
): Promise<Blob> {
  const res = await fetch("/api/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      deck_name: deckName,
      direction,
      cards,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Export failed");
  }
  return res.blob();
}

export async function fetchGrammarSummary(): Promise<GrammarSummary> {
  const res = await fetch("/api/grammar/summary");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Could not load grammar summary");
  }
  return res.json();
}

export async function fetchGrammarPoints(filters?: {
  level?: string;
  cluster?: string;
  importance?: number | null;
  q?: string;
}): Promise<GrammarPoint[]> {
  const params = new URLSearchParams();
  if (filters?.level && filters.level !== "ALL") params.set("level", filters.level);
  if (filters?.cluster && filters.cluster !== "ALL") params.set("cluster", filters.cluster);
  if (filters?.importance) params.set("importance", String(filters.importance));
  if (filters?.q?.trim()) params.set("q", filters.q.trim());
  const qs = params.toString();
  const res = await fetch(`/api/grammar/points${qs ? `?${qs}` : ""}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Could not load grammar points");
  }
  const data = await res.json();
  return data.items || [];
}


export interface PracticeVocabHint {
  word: string;
  zh: string;
  pinyin: string;
  meaning: string;
}

export interface PracticeSentenceItem {
  en: string;
  remark?: string;
  vocab_hints: PracticeVocabHint[];
}

export interface PracticePrompt {
  context_tag: string;
  intention: string;
  sentences: PracticeSentenceItem[];
  english_cues: string[];
}

export interface PracticeEvaluation {
  verdict: "great" | "almost" | "needs_work";
  feedback: string;
  corrected_sentences?: Array<{ zh: string; pinyin: string; en: string }>;
  corrected_zh: string;
  corrected_pinyin: string;
  corrected_en: string;
  suggested_rating: 1 | 2 | 3 | 4;
}

export async function generatePracticePromptApi(
  point: GrammarPoint,
  settings: AiSettings,
  previousIntentions: string[] = [],
  customInstruction: string = "",
  currentPrompt?: PracticePrompt | null
): Promise<PracticePrompt> {
  const res = await fetch("/api/practice/generate-prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      point,
      previous_intentions: previousIntentions,
      custom_instruction: customInstruction,
      current_prompt: currentPrompt || null,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Prompt generation failed (${res.status})`);
  }
  return res.json();
}

export async function evaluatePracticeAnswerApi(
  point: GrammarPoint,
  prompt: PracticePrompt,
  userAnswer: string,
  settings: AiSettings
): Promise<PracticeEvaluation> {
  const res = await fetch("/api/practice/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      point,
      intention: prompt.intention,
      english_cues: prompt.english_cues,
      sentences: prompt.sentences || [],
      user_answer: userAnswer,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Evaluation failed (${res.status})`);
  }
  return res.json();
}


export interface ReferencedGrammarCard {
  id: number;
  hsk_level: string;
  pattern: string;
  short_title: string;
}

export interface PracticeFollowupReply {
  answer: string;
  referenced_cards?: ReferencedGrammarCard[];
  examples: Array<{ zh: string; pinyin: string; en: string }>;
}

export async function practiceFollowupApi(
  point: GrammarPoint,
  intention: string,
  userAnswer: string,
  evaluation: PracticeEvaluation,
  history: Array<{ role: string; content: string }>,
  question: string,
  settings: AiSettings,
  customPoints: GrammarPoint[] = []
): Promise<PracticeFollowupReply> {
  const res = await fetch("/api/practice/followup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      point,
      intention,
      user_answer: userAnswer,
      evaluation,
      history,
      question,
      custom_points: customPoints,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Follow-up failed (${res.status})`);
  }
  return res.json();
}

export async function generatePracticeExamplesApi(
  point: GrammarPoint,
  count: number,
  settings: AiSettings
): Promise<Array<{ zh: string; pinyin: string; en: string }>> {
  const res = await fetch("/api/practice/examples", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      point,
      count,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not generate examples (${res.status})`);
  }
  const data = await res.json();
  return data.examples || [];
}


export interface GrammarDuplicateMatch {
  id: number;
  hsk_level: string;
  pattern: string;
  short_title: string;
  reason: string;
}

export async function generateGrammarDraftApi(
  prompt: string,
  settings: AiSettings,
  customPoints: GrammarPoint[] = []
): Promise<{ draft: GrammarPoint; duplicate: GrammarDuplicateMatch | null }> {
  const res = await fetch("/api/grammar/generate-draft", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      prompt,
      custom_points: customPoints,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not generate draft (${res.status})`);
  }
  return res.json();
}


export interface MindmapSuggestedCard {
  id: number;
  hsk_level: string;
  pattern: string;
  short_title: string;
  why: string;
}

export interface MindmapDiscoverResponse {
  action?: "chat" | "search" | "propose";
  searched?: boolean;
  reply: string;
  no_hsk_match: boolean;
  ready_to_create?: boolean;
  suggested_topic: {
    title: string;
    intent: string;
  };
  suggested_cards: MindmapSuggestedCard[];
}

export interface MindmapSynthesizeResponse {
  title: string;
  pattern: string;
  intent: string;
  summary: string;
  how_to_use: string;
  examples: Array<{ zh: string; pinyin: string; en: string }>;
  linked_grammar_ids: number[];
}

export interface MindmapOrganizeResponse {
  groups: Array<{ id: string; name: string; description: string; color: string }>;
  node_groups: Record<string, string>;
  edges: Array<{ from_id: number; to_id: number; label: string }>;
}

export async function discoverMindmapTopicApi(
  message: string,
  history: Array<{ role: string; content: string }>,
  existingNodes: Array<{ id: number; title: string; intent: string }>,
  settings: AiSettings,
  customPoints: GrammarPoint[] = [],
  matchedCardsSoFar: Array<MindmapSuggestedCard & { selected: boolean }> = [],
  forceSearch: boolean = false
): Promise<MindmapDiscoverResponse> {
  const res = await fetch("/api/mindmap/discover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      message,
      history,
      existing_nodes: existingNodes,
      matched_cards_so_far: matchedCardsSoFar,
      custom_points: customPoints,
      force_search: forceSearch,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Discovery failed (${res.status})`);
  }
  return res.json();
}

export async function synthesizeMindmapNodeApi(
  title: string,
  intent: string,
  linkedIds: number[],
  conversationNotes: string,
  settings: AiSettings,
  customPoints: GrammarPoint[] = []
): Promise<MindmapSynthesizeResponse> {
  const res = await fetch("/api/mindmap/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      title,
      intent,
      linked_ids: linkedIds,
      conversation_notes: conversationNotes,
      custom_points: customPoints,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Synthesis failed (${res.status})`);
  }
  return res.json();
}

export async function organizeMindmapGraphApi(
  nodes: Array<{ id: number; title: string; pattern: string; intent: string }>,
  settings: AiSettings
): Promise<MindmapOrganizeResponse> {
  const res = await fetch("/api/mindmap/organize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      nodes,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Graph organization failed (${res.status})`);
  }
  return res.json();
}


export interface ChineseGlossToken {
  text: string;
  is_zh: boolean;
  pinyin: string;
  meaning: string;
}

export interface BilingualPart {
  zh: string;
  en: string;
  tokens: ChineseGlossToken[];
}

export interface ConversationCardProposal {
  reply: string;
  no_hsk_match: boolean;
  suggested_topic: {
    title: string;
    intent: string;
  };
  suggested_cards: MindmapSuggestedCard[];
}

export interface ConversationTurnResponse {
  user_has_zh: boolean;
  user_parts: BilingualPart[];
  reply_parts: BilingualPart[];
  card_proposal: ConversationCardProposal | null;
}

export type CorrectionTag = "grammar" | "naturalness";

export interface ConversationCorrectResponse {
  is_natural: boolean;
  tags: CorrectionTag[];
  explanation: string;
  corrected_parts: BilingualPart[];
}

export async function glossChineseApi(text: string): Promise<ChineseGlossToken[]> {
  const res = await fetch("/api/chinese/gloss", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data.tokens) ? data.tokens : [];
}

// Deduplicated in-memory Blob URL cache for instant Mandarin TTS replay & prefetching
const speakAudioUrlCache = new Map<string, string>();
const speakAudioInflight = new Map<string, Promise<string>>();

export async function fetchSpeakAudioUrl(text: string): Promise<string> {
  const clean = (text || "").trim();
  if (!clean) throw new Error("No text to speak");
  const cached = speakAudioUrlCache.get(clean);
  if (cached) return cached;

  const inflight = speakAudioInflight.get(clean);
  if (inflight) return inflight;

  const promise = (async () => {
    const res = await fetch("/api/audio/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean, kind: "sentence" }),
    });
    if (!res.ok) {
      throw new Error(`Audio generation failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    // Keep cache bounded (~150 entries)
    if (speakAudioUrlCache.size >= 150) {
      const oldestKey = speakAudioUrlCache.keys().next().value;
      if (oldestKey) {
        const oldestUrl = speakAudioUrlCache.get(oldestKey);
        if (oldestUrl) URL.revokeObjectURL(oldestUrl);
        speakAudioUrlCache.delete(oldestKey);
      }
    }
    speakAudioUrlCache.set(clean, url);
    return url;
  })().finally(() => {
    speakAudioInflight.delete(clean);
  });

  speakAudioInflight.set(clean, promise);
  return promise;
}

export function prefetchSpeakAudio(text: string): void {
  const clean = (text || "").trim();
  if (!clean || speakAudioUrlCache.has(clean) || speakAudioInflight.has(clean)) {
    return;
  }
  void fetchSpeakAudioUrl(clean).catch(() => {
    // ignore background prefetch failures
  });
}

export interface ConversationStreamCallbacks {
  onUserUpdate?: (userHasZh: boolean, parts: BilingualPart[], isFinalPart: boolean) => void;
  onReplyUpdate?: (parts: BilingualPart[], isFinalPart: boolean) => void;
  onFlashcardLoading?: () => void;
}

export async function conversationTurnStreamApi(
  message: string,
  history: Array<{ role: "user" | "assistant"; zh: string; en: string }>,
  flashcardMode: boolean,
  existingNodes: Array<{ id: number; title: string; intent: string }>,
  settings: AiSettings,
  customPoints: GrammarPoint[] = [],
  partnerPersonality: string = "",
  customSystemPrompt: string = "",
  callbacks: ConversationStreamCallbacks = {}
): Promise<ConversationTurnResponse> {
  const res = await fetch("/api/conversation/turn/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      message,
      history,
      flashcard_mode: flashcardMode,
      existing_nodes: existingNodes,
      custom_points: customPoints,
      partner_personality: partnerPersonality,
      custom_system_prompt: customSystemPrompt,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Conversation failed (${res.status})`);
  }
  if (!res.body) {
    return conversationTurnApi(
      message,
      history,
      flashcardMode,
      existingNodes,
      settings,
      customPoints,
      partnerPersonality,
      customSystemPrompt
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResponse: ConversationTurnResponse | null = null;

  const processBlock = (block: string) => {
    for (const rawLine of block.split("\n")) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(jsonStr);
      } catch {
        continue;
      }
      const evType = ev.event;
      if (evType === "error") {
        throw new Error(String(ev.detail || "Conversation failed."));
      } else if (evType === "user_delta" || evType === "user_part") {
        callbacks.onUserUpdate?.(
          Boolean(ev.user_has_zh),
          (ev.parts as BilingualPart[]) || [],
          evType === "user_part"
        );
      } else if (evType === "reply_delta" || evType === "reply_part") {
        callbacks.onReplyUpdate?.(
          (ev.parts as BilingualPart[]) || [],
          evType === "reply_part"
        );
      } else if (evType === "flashcard_loading") {
        callbacks.onFlashcardLoading?.();
      } else if (evType === "done") {
        finalResponse = {
          user_has_zh: Boolean(ev.user_has_zh),
          user_parts: (ev.user_parts as BilingualPart[]) || [],
          reply_parts: (ev.reply_parts as BilingualPart[]) || [],
          card_proposal: (ev.card_proposal as ConversationCardProposal | null) ?? null,
        };
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf("\n\n");
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      processBlock(block);
      sepIdx = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) {
    processBlock(buffer);
  }

  if (!finalResponse) {
    throw new Error("Stream ended unexpectedly. Please try again.");
  }
  return finalResponse;
}

export async function conversationTurnApi(
  message: string,
  history: Array<{ role: "user" | "assistant"; zh: string; en: string }>,
  flashcardMode: boolean,
  existingNodes: Array<{ id: number; title: string; intent: string }>,
  settings: AiSettings,
  customPoints: GrammarPoint[] = [],
  partnerPersonality: string = "",
  customSystemPrompt: string = ""
): Promise<ConversationTurnResponse> {
  const res = await fetch("/api/conversation/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      message,
      history,
      flashcard_mode: flashcardMode,
      existing_nodes: existingNodes,
      custom_points: customPoints,
      partner_personality: partnerPersonality,
      custom_system_prompt: customSystemPrompt,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Conversation failed (${res.status})`);
  }
  return res.json();
}

export async function conversationCorrectApi(
  userZh: string,
  userEn: string,
  history: Array<{ role: "user" | "assistant"; zh: string; en: string }>,
  settings: AiSettings
): Promise<ConversationCorrectResponse> {
  const res = await fetch("/api/conversation/correct", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      api_key: settings.apiKey,
      model: settings.model,
      base_url: settings.baseUrl,
      user_zh: userZh,
      user_en: userEn,
      history,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Correction failed (${res.status})`);
  }
  return res.json();
}


export type GeoGameCategory =
  | "provinces"
  | "cities"
  | "beijing_map"
  | "beijing_subway"
  | "pin_the_dish"
  | "history"
  | "culture"
  | "politics"
  | "pop_culture"
  | "vocab"
  | "higher_lower"
  | "estimating"
  | "rank_it"
  | "double_or_nothing"
  | "real_or_bs";
export type GeoGamePhase = "lobby" | "playing" | "reveal" | "finished";

export interface GeoGamePlayer {
  id: string;
  name: string;
  color: string;
  is_host: boolean;
  score: number;
  has_guessed: boolean;
  missed_streak?: number;
}

export interface ActiveGameRoomSummary {
  code: string;
  host_name: string;
  phase: "lobby" | "playing" | "reveal";
  player_count: number;
  player_names: string[];
  current_round: number;
  total_rounds: number;
  categories: GeoGameCategory[];
  updated_at: number;
}

export interface GeoGamePrompt {
  round_number: number;
  total_rounds: number;
  id: string;
  type:
    | "city"
    | "province"
    | "beijing_district"
    | "beijing_site"
    | "beijing_subway"
    | "pin_the_dish"
    | "trivia"
    | "vocab"
    | "higher_lower"
    | "estimating"
    | "rank_it"
    | "double_or_nothing"
    | "real_or_bs";
  // Map / Vocab / Subway fields
  zh?: string;
  pinyin?: string;
  en?: string;
  name?: string;
  region?: string;
  hsk_level?: number;
  // Trivia fields
  category?: string;
  question?: string;
  options?: string[];
  // Higher or Lower (4-step gauntlet) fields
  emoji?: string;
  metric?: string;
  higher_label?: string;
  lower_label?: string;
  hl_step?: number;
  hl_total_steps?: number;
  hl_step_seconds?: number;
  hl_streak?: number;
  hl_done?: boolean;
  hl_failed_step?: number | null;
  hl_timed_out?: boolean;
  hl_last_reveal?: {
    step: number;
    left_name?: string;
    left_display?: string;
    right_name?: string;
    right_display?: string;
    statement?: string;
    is_real?: boolean;
    correct: boolean;
    timed_out?: boolean;
    fact?: string;
  } | null;
  statement?: string;
  left?: { name: string; zh?: string; value: number; display: string };
  right?: { name: string; zh?: string; value?: number; display?: string };
  // Estimating slider fields
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  // Rank It! fields
  prompt?: string;
  top_label?: string;
  bottom_label?: string;
  items?: Array<{ id: string; name: string; zh?: string }>;
  // Double or Nothing fields
  wager_locked?: boolean;
  my_wager?: number | null;
  min_wager?: number;
  max_wager?: number;
  wager_step?: number;
}

export interface GeoGameRevealGuess {
  player_id: string;
  name: string;
  color: string;
  lat?: number;
  lng?: number;
  distance_km?: number;
  inside_province?: boolean;
  picked_region?: { zh: string; en: string } | null;
  choice_index?: number;
  text_answer?: string;
  line_id?: string;
  hl_streak?: number;
  estimate_value?: number;
  diff?: number;
  order?: string[];
  correct_slots?: number;
  wager?: number;
  note?: string;
  is_correct?: boolean;
  glitch_5x?: boolean;
  roast_tag?: string;
  points: number;
}

export interface GeoGameRoundResults {
  type:
    | "city"
    | "province"
    | "beijing_district"
    | "beijing_site"
    | "beijing_subway"
    | "pin_the_dish"
    | "trivia"
    | "vocab"
    | "higher_lower"
    | "estimating"
    | "rank_it"
    | "double_or_nothing"
    | "real_or_bs";
  target?: {
    lat: number;
    lng: number;
    zh: string;
    pinyin: string;
    en: string;
    type: "city" | "province" | "beijing_district" | "beijing_site" | "pin_the_dish";
    region: string;
    fact: string;
    map_name?: string;
  };
  correct_index?: number;
  fact?: string;
  left_value?: number;
  left_display?: string;
  right_value?: number;
  right_display?: string;
  chain?: Array<{
    name: string;
    zh?: string;
    value: number;
    display: string;
    fact?: string;
  }>;
  answer?: number;
  min?: number;
  max?: number;
  unit?: string;
  correct_items?: Array<{ id: string; name: string; zh?: string; stat: string }>;
  statements?: Array<{
    statement: string;
    is_real: boolean;
    category?: string;
    fact?: string;
  }>;
  question?: string;
  options?: string[];
  vocab_answer?: {
    canonical_zh: string;
    pinyin: string;
    accepted_zh: string[];
    en: string;
  };
  subway_target?: {
    id: string;
    name: string;
    zh: string;
    color: string;
    fact: string;
  };
  glitch_event?: {
    player_id: string;
    player_name: string;
    base_points: number;
    boosted_points: number;
    multiplier: number;
  };
  roast?: {
    id: string;
    player_id: string;
    emoji: string;
    tag: string;
    text: string;
  };
  guesses: GeoGameRevealGuess[];
}

export interface GeoGameFinalStanding {
  id: string;
  name: string;
  color: string;
  score: number;
  accuracy_pct: number;
  avg_distance_km: number;
  trivia_correct?: number;
  trivia_total?: number;
  vocab_correct?: number;
  vocab_total?: number;
  best_round: {
    zh: string;
    en: string;
    distance_km: number;
    points: number;
  } | null;
  multiplayer_rounds?: number;
  multiplayer_score?: number;
  category_stats?: Record<
    string,
    {
      rounds: number;
      points: number;
      max_points: number;
    }
  >;
}

export interface GeoGameState {
  code: string;
  phase: GeoGamePhase;
  categories: GeoGameCategory[];
  vocab_max_hsk?: number;
  timer_seconds: number;
  seconds_remaining: number | null;
  total_rounds: number;
  current_round: number;
  host_id: string;
  players: GeoGamePlayer[];
  kick_suggestions?: Array<{
    id: string;
    name: string;
    color: string;
    missed_streak: number;
  }>;
  you_were_kicked?: boolean;
  current_prompt: GeoGamePrompt | null;
  my_guess: {
    lat?: number;
    lng?: number;
    choice_index?: number;
    text_answer?: string;
    line_id?: string;
    estimate_value?: number;
    order?: string[];
    wager?: number;
    done?: boolean;
    hl_step?: number;
    hl_streak?: number;
    hl_done?: boolean;
  } | null;
  round_results: GeoGameRoundResults | null;
  final_summary: {
    max_possible_score: number;
    total_rounds: number;
    player_count?: number;
    standings: GeoGameFinalStanding[];
  } | null;
  chat_messages?: Array<{
    id: string;
    from_id: string;
    from_name: string;
    from_color: string;
    text: string;
    is_private: boolean;
    target_ids: string[];
    target_names: string[];
    ts: number;
  }>;
  recent_emotes?: Array<{
    id: string;
    emote_id: string;
    from_id: string;
    from_name: string;
    from_color: string;
    is_private: boolean;
    target_ids: string[];
    target_names: string[];
    ts: number;
  }>;
  recent_earthquakes?: Array<{
    id: string;
    penalty: number;
    affected_count?: number;
    total_players?: number;
    emoji?: string;
    eyebrow?: string;
    title?: string;
    reason?: string;
    ts: number;
  }>;
  updated_at?: number;
}

export async function createGeoGameApi(
  hostName: string,
  rounds: number,
  categories: GeoGameCategory[],
  timerSeconds: number = 0,
  vocabMaxHsk: number = 4,
  aiSettings?: AiSettings,
  categoryWeights?: Partial<Record<GeoGameCategory, number>>
): Promise<{ code: string; player_id: string; state: GeoGameState }> {
  const res = await fetch("/api/game/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      host_name: hostName,
      rounds,
      categories,
      category_weights: categoryWeights || {},
      timer_seconds: timerSeconds,
      vocab_max_hsk: vocabMaxHsk,
      provider: aiSettings?.provider || "deepseek",
      api_key: aiSettings?.apiKey || "",
      model: aiSettings?.model || "",
      base_url: aiSettings?.baseUrl || "",
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not create session (${res.status})`);
  }
  return res.json();
}

export async function joinGeoGameApi(
  code: string,
  playerName: string
): Promise<{ code: string; player_id: string; state: GeoGameState }> {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_name: playerName }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not join session (${res.status})`);
  }
  return res.json();
}

export async function getGeoGameStateApi(
  code: string,
  playerId?: string
): Promise<GeoGameState> {
  const q = playerId ? `?player_id=${encodeURIComponent(playerId)}` : "";
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}${q}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Session unavailable (${res.status})`);
  }
  return res.json();
}

export async function startGeoGameApi(
  code: string,
  playerId: string
): Promise<GeoGameState> {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_id: playerId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not start game (${res.status})`);
  }
  return res.json();
}

export async function submitGeoGuessApi(
  code: string,
  playerId: string,
  payload: {
    lat?: number;
    lng?: number;
    choiceIndex?: number;
    textAnswer?: string;
    lineId?: string;
    estimateValue?: number;
    order?: string[];
    wager?: number;
  }
): Promise<GeoGameState> {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/guess`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      player_id: playerId,
      lat: payload.lat,
      lng: payload.lng,
      choice_index: payload.choiceIndex,
      text_answer: payload.textAnswer,
      line_id: payload.lineId,
      estimate_value: payload.estimateValue,
      order: payload.order,
      wager: payload.wager,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not submit guess (${res.status})`);
  }
  return res.json();
}

export async function advanceGeoRoundApi(
  code: string,
  playerId: string
): Promise<GeoGameState> {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/next`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_id: playerId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not advance round (${res.status})`);
  }
  return res.json();
}

export async function restartGeoGameApi(
  code: string,
  playerId: string,
  rounds?: number,
  categories?: GeoGameCategory[]
): Promise<GeoGameState> {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/restart`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_id: playerId, rounds, categories }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not restart game (${res.status})`);
  }
  return res.json();
}

export async function postGeoChatApi(
  code: string,
  playerId: string,
  text: string,
  targetIds: string[] = []
) {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      player_id: playerId,
      text,
      target_ids: targetIds,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not send message (${res.status})`);
  }
  return res.json();
}

export async function postGeoEmoteApi(
  code: string,
  playerId: string,
  emoteId: string,
  targetIds: string[] = []
) {
  const res = await fetch(`/api/game/sessions/${encodeURIComponent(code)}/emote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      player_id: playerId,
      emote_id: emoteId,
      target_ids: targetIds,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not send emote (${res.status})`);
  }
  return res.json();
}

export async function triggerGeoEarthquakeApi(
  code: string,
  playerId: string
): Promise<{
  event: { id: string; penalty: number; ts: number };
  state: GeoGameState;
}> {
  const res = await fetch(
    `/api/game/sessions/${encodeURIComponent(code)}/earthquake`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: playerId }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Earthquake failed (${res.status})`);
  }
  return res.json();
}

export async function listActiveGeoGamesApi(): Promise<{
  sessions: ActiveGameRoomSummary[];
}> {
  const res = await fetch("/api/game/sessions");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not load ongoing games (${res.status})`);
  }
  return res.json();
}

export async function leaveGeoGameApi(
  code: string,
  playerId: string
): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/api/game/sessions/${encodeURIComponent(code)}/leave`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: playerId }),
    }
  );
  if (!res.ok) {
    return { ok: false };
  }
  return res.json();
}

export async function kickGeoPlayerApi(
  code: string,
  playerId: string,
  targetPlayerId: string
): Promise<GeoGameState> {
  const res = await fetch(
    `/api/game/sessions/${encodeURIComponent(code)}/kick`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        player_id: playerId,
        target_player_id: targetPlayerId,
      }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not kick player (${res.status})`);
  }
  return res.json();
}

export type LearnCategory =
  | "provinces"
  | "cities"
  | "history"
  | "chengyu"
  | "holidays"
  | "menus"
  | "subway";

export interface LearnCitySummary {
  id: string;
  zh: string;
  pinyin: string;
  en: string;
  fact: string;
}

export interface LearnProvince {
  id: string;
  zh: string;
  pinyin: string;
  en: string;
  lat: number;
  lng: number;
  region: string;
  region_zh: string;
  fact: string;
  overview: string;
  map_name: string;
  abbr: string;
  admin_type: string;
  capital_zh: string;
  capital_pinyin: string;
  capital_en: string;
  highlights: string[];
  landmarks: string[];
  cuisine: string[];
  major_cities: LearnCitySummary[];
}

export interface LearnCity {
  id: string;
  zh: string;
  pinyin: string;
  en: string;
  province: string;
  province_zh: string;
  province_id: string;
  region: string;
  region_zh: string;
  capital_of_province: boolean;
  lat: number;
  lng: number;
  fact: string;
}

export interface LearnHistoryEvent {
  id: string;
  year_sort: number;
  year_label: string;
  level: "major" | "detail";
  era: string;
  era_color: string;
  dynasty_group: string;
  dynasty_color: string;
  dynasty: string;
  title: string;
  zh: string;
  pinyin: string;
  summary: string;
  details: string[];
  key_figures: string[];
  significance: string;
}

export async function fetchLearnProvinces(): Promise<LearnProvince[]> {
  const res = await fetch("/api/learn/provinces");
  if (!res.ok) throw new Error(`Failed to load provinces (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function fetchLearnCities(): Promise<LearnCity[]> {
  const res = await fetch("/api/learn/cities");
  if (!res.ok) throw new Error(`Failed to load cities (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function fetchLearnHistory(): Promise<LearnHistoryEvent[]> {
  const res = await fetch("/api/learn/history");
  if (!res.ok) throw new Error(`Failed to load history (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export interface LearnChengyu {
  id: string;
  zh: string;
  pinyin: string;
  theme: string;
  frequency: string;
  literal: string;
  meaning: string;
  chars: Array<{ ch: string; py: string; gloss: string }>;
  origin: string;
  example_zh: string;
  example_pinyin: string;
  example_en: string;
  zh_tokens: ChineseGlossToken[];
  example_tokens: ChineseGlossToken[];
}

export interface LearnHoliday {
  id: string;
  month_order: number;
  season: string;
  kind: string;
  public_holiday: boolean;
  days_off: string;
  date_label: string;
  dates_by_year?: Record<string, { month: number; day: number; span: number }>;
  zh: string;
  pinyin: string;
  en: string;
  summary: string;
  customs: string[];
  foods: Array<{ zh: string; en: string; tokens: ChineseGlossToken[] }>;
  greeting_zh: string;
  greeting_pinyin: string;
  greeting_en: string;
  zh_tokens: ChineseGlossToken[];
  greeting_tokens: ChineseGlossToken[];
}

export interface LearnMenuDish {
  zh: string;
  pinyin: string;
  en: string;
  desc: string;
  price: string;
  tags: string[];
  zh_tokens: ChineseGlossToken[];
}

export interface LearnMenu {
  id: string;
  name_en: string;
  name_zh: string;
  pinyin: string;
  region: string;
  vibe: string;
  accent: string;
  name_tokens: ChineseGlossToken[];
  sections: Array<{
    title_zh: string;
    title_en: string;
    title_tokens: ChineseGlossToken[];
    dishes: LearnMenuDish[];
  }>;
  ordering_phrases: Array<{
    zh: string;
    pinyin: string;
    en: string;
    zh_tokens: ChineseGlossToken[];
  }>;
}

export async function fetchLearnChengyu(): Promise<LearnChengyu[]> {
  const res = await fetch("/api/learn/chengyu");
  if (!res.ok) throw new Error(`Failed to load chengyu (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function fetchLearnHolidays(): Promise<LearnHoliday[]> {
  const res = await fetch("/api/learn/holidays");
  if (!res.ok) throw new Error(`Failed to load holidays (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export interface LearnSubwayIntersection {
  line_id: string;
  name: string;
  zh: string;
  color: string;
}

export interface LearnSubwayStation {
  zh: string;
  pinyin: string;
  en: string;
  intersections: LearnSubwayIntersection[];
  zh_tokens: ChineseGlossToken[];
}

export interface LearnSubwayLine {
  id: string;
  name: string;
  zh: string;
  color: string;
  is_loop: boolean;
  fact: string;
  start_station: { zh: string; pinyin: string; en: string };
  end_station: { zh: string; pinyin: string; en: string };
  station_count: number;
  interchange_count: number;
  stations: LearnSubwayStation[];
}

export async function fetchLearnMenus(): Promise<LearnMenu[]> {
  const res = await fetch("/api/learn/menus");
  if (!res.ok) throw new Error(`Failed to load menus (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function fetchLearnSubway(): Promise<LearnSubwayLine[]> {
  const res = await fetch("/api/learn/subway");
  if (!res.ok) throw new Error(`Failed to load subway lines (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function exportLearnApkg(
  category: LearnCategory,
  itemIds?: string[]
): Promise<Blob> {
  const res = await fetch("/api/learn/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      category,
      item_ids: itemIds && itemIds.length > 0 ? itemIds : undefined,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Could not export deck (${res.status})`);
  }
  return res.blob();
}
