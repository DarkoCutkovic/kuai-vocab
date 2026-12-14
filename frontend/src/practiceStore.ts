/**
 * Practice Mode persistence layer.
 * Currently backed by browser localStorage + JSON export/import backup,
 * structured cleanly so a cloud sync adapter (Supabase/Postgres) can plug in later.
 */

import { createNewFsrsCard, scheduleFsrs, type FsrsCard, type FsrsRating } from "./fsrs";

export const PRACTICE_DECK_NAME = "Grammar Practice";
const STORAGE_KEY = "kuai-vocab:practice-deck-v1";

export interface PracticeCardEntry {
  grammarId: number;
  addedAt: string;
  fsrs: FsrsCard;
}

export interface PracticeReviewLog {
  grammarId: number;
  rating: FsrsRating;
  reviewedAt: string;
  scheduledDays: number;
}

export interface PracticeDeckState {
  version: 1;
  deckName: string;
  dailyLimit: number;
  updatedAt: string;
  cards: Record<number, PracticeCardEntry>;
  reviewLog: PracticeReviewLog[];
}

export const DEFAULT_DAILY_LIMIT = 20;

function emptyDeck(): PracticeDeckState {
  return {
    version: 1,
    deckName: PRACTICE_DECK_NAME,
    dailyLimit: DEFAULT_DAILY_LIMIT,
    updatedAt: new Date().toISOString(),
    cards: {},
    reviewLog: [],
  };
}

export function loadPracticeDeck(): PracticeDeckState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyDeck();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.cards !== "object") {
      return emptyDeck();
    }
    const lim = Number(parsed.dailyLimit);
    return {
      version: 1,
      deckName: parsed.deckName || PRACTICE_DECK_NAME,
      dailyLimit: Number.isFinite(lim) && lim >= 1 && lim <= 200 ? Math.round(lim) : DEFAULT_DAILY_LIMIT,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      cards: parsed.cards || {},
      reviewLog: Array.isArray(parsed.reviewLog) ? parsed.reviewLog : [],
    };
  } catch {
    return emptyDeck();
  }
}

export function setDailyPracticeLimit(
  state: PracticeDeckState,
  limit: number
): PracticeDeckState {
  const clamped = Math.max(1, Math.min(200, Math.round(limit) || DEFAULT_DAILY_LIMIT));
  return {
    ...state,
    dailyLimit: clamped,
    updatedAt: new Date().toISOString(),
  };
}

export function countReviewedToday(
  state: PracticeDeckState,
  now: Date = new Date()
): number {
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const seen = new Set<number>();
  for (const log of state.reviewLog) {
    const ts = new Date(log.reviewedAt).getTime();
    if (ts >= startOfDay) {
      seen.add(log.grammarId);
    }
  }
  return seen.size;
}

export function savePracticeDeck(state: PracticeDeckState): void {
  try {
    const payload: PracticeDeckState = {
      ...state,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function addGrammarToPractice(
  state: PracticeDeckState,
  grammarId: number
): PracticeDeckState {
  if (state.cards[grammarId]) return state;
  const now = new Date();
  return {
    ...state,
    updatedAt: now.toISOString(),
    cards: {
      ...state.cards,
      [grammarId]: {
        grammarId,
        addedAt: now.toISOString(),
        fsrs: createNewFsrsCard(now),
      },
    },
  };
}

export function removeGrammarFromPractice(
  state: PracticeDeckState,
  grammarId: number
): PracticeDeckState {
  if (!state.cards[grammarId]) return state;
  const nextCards = { ...state.cards };
  delete nextCards[grammarId];
  return {
    ...state,
    updatedAt: new Date().toISOString(),
    cards: nextCards,
  };
}

export function recordFsrsReview(
  state: PracticeDeckState,
  grammarId: number,
  rating: FsrsRating,
  now: Date = new Date()
): PracticeDeckState {
  const existing = state.cards[grammarId];
  if (!existing) return state;
  const { card: nextFsrs } = scheduleFsrs(existing.fsrs, rating, now);
  return {
    ...state,
    updatedAt: now.toISOString(),
    cards: {
      ...state.cards,
      [grammarId]: {
        ...existing,
        fsrs: nextFsrs,
      },
    },
    reviewLog: [
      ...state.reviewLog.slice(-499),
      {
        grammarId,
        rating,
        reviewedAt: now.toISOString(),
        scheduledDays: nextFsrs.scheduled_days,
      },
    ],
  };
}

export function exportPracticeJson(state: PracticeDeckState): string {
  return JSON.stringify(state, null, 2);
}

export function parsePracticeBackup(rawJson: string): PracticeDeckState {
  const parsed = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== "object" || typeof parsed.cards !== "object") {
    throw new Error("Invalid backup file format.");
  }
  const cleanCards: Record<number, PracticeCardEntry> = {};
  for (const [k, val] of Object.entries(parsed.cards)) {
    const id = Number(k);
    const entry = val as PracticeCardEntry;
    if (Number.isFinite(id) && entry && entry.fsrs && typeof entry.fsrs.due === "string") {
      cleanCards[id] = {
        grammarId: id,
        addedAt: entry.addedAt || new Date().toISOString(),
        fsrs: entry.fsrs,
      };
    }
  }
  const lim = Number(parsed.dailyLimit);
  return {
    version: 1,
    deckName: PRACTICE_DECK_NAME,
    dailyLimit: Number.isFinite(lim) && lim >= 1 && lim <= 200 ? Math.round(lim) : DEFAULT_DAILY_LIMIT,
    updatedAt: new Date().toISOString(),
    cards: cleanCards,
    reviewLog: Array.isArray(parsed.reviewLog) ? parsed.reviewLog : [],
  };
}
