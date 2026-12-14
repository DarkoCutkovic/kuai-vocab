import type { AiSettings, AutofillResponse, CardDirection, VocabCard } from "./types";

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
