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
}

export type AutofillResponse = Omit<
  VocabCard,
  "id" | "status" | "error" | "inputWord" | "inputSentence"
>;
