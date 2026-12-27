export type CardDirection = "en-to-zh" | "zh-to-en" | "both";
export type AiProvider = "deepseek" | "openai" | "gemini" | "custom";

export interface AiSettings {
  provider: AiProvider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface VocabCard {
  id: string;
  status: "loading" | "ready" | "error";
  error?: string;
  inputWord: string;
  inputSentence: string;

  // Exact 19 HSK Anki fields
  Key: string;
  Simplified: string;
  Traditional: string;
  "Pinyin.1": string;
  "Pinyin.2": string;
  Meaning: string;
  "Part of speech": string;
  Audio: string;
  Homophone: string;
  Homograph: string;
  SentenceSimplified: string;
  SentenceTraditional: string;
  SentenceSimplifiedCloze: string;
  SentenceTraditionalCloze: string;
  "SentencePinyin.1": string;
  "SentencePinyin.2": string;
  SentenceMeaning: string;
  SentenceAudio: string;
  SentenceImage: string;

  // Media helpers
  audioFile: string;
  sentenceAudioFile: string;
  imageFile: string;
  candidateImages: string[];
  imageUrls?: Record<string, string>;
  imageDataUrls?: Record<string, string>;
  imageQuery: string;
  inputLanguage?: "zh" | "en";
  aiFixedReason?: string;
  /** UI-only origin label shown in the Deck Queue list; never exported into the Anki card */
  origin?: string;
}

export type AutofillResponse = Omit<
  VocabCard,
  "id" | "status" | "error" | "inputWord" | "inputSentence"
>;

export interface GrammarExample {
  zh: string;
  pinyin: string;
  en: string;
}

export interface GrammarPoint {
  id: number;
  hsk_level: string;
  hsk_order: number;
  pattern: string;
  short_title: string;
  cluster_id: string;
  cluster_name: string;
  cluster_color: string;
  subcategory: string;
  importance: 1 | 2 | 3;
  when_to_use: string;
  how_to_use: string;
  examples: GrammarExample[];
}

export interface GrammarClusterSummary {
  id: string;
  name: string;
  description: string;
  color: string;
  total: number;
  core_count: number;
  by_level: Record<string, number>;
}

export interface GrammarSummary {
  total: number;
  levels: Array<{ level: string; order: number; count: number }>;
  clusters: GrammarClusterSummary[];
  importance_counts: Record<string, number>;
}
