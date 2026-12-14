/**
 * Faithful Anki FSRS-5 (Free Spaced Repetition Scheduler) implementation.
 * Uses Anki's default 19 parameters (w[0..18]) and 90% target retention.
 */

export type FsrsState = "New" | "Learning" | "Review" | "Relearning";
export type FsrsRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface FsrsCard {
  due: string; // ISO timestamp
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  state: FsrsState;
  last_review: string | null;
}

export interface FsrsScheduleOption {
  rating: FsrsRating;
  label: "Again" | "Hard" | "Good" | "Easy";
  intervalLabel: string;
  card: FsrsCard;
}

// Default FSRS-5 parameters from open-spaced-repetition / Anki
const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
];

const REQUEST_RETENTION = 0.9;
const MAXIMUM_INTERVAL = 36500; // 100 years
const FACTOR = 19 / 81;
const DECAY = -0.5;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function daysBetween(earlier: Date, later: Date): number {
  return Math.max(0, (later.getTime() - earlier.getTime()) / (24 * 60 * 60 * 1000));
}

function initStability(rating: FsrsRating): number {
  return Math.max(0.1, W[rating - 1]);
}

function initDifficulty(rating: FsrsRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function forgettingCurve(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

function nextInterval(stability: number): number {
  const raw = (stability / FACTOR) * (Math.pow(REQUEST_RETENTION, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAXIMUM_INTERVAL);
}

function meanReversion(init: number, current: number): number {
  return W[7] * init + (1 - W[7]) * current;
}

function nextDifficulty(d: number, rating: FsrsRating): number {
  const delta = -W[6] * (rating - 3);
  const nextD = d + delta * ((10 - d) / 9);
  return clamp(meanReversion(initDifficulty(4), nextD), 1, 10);
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: FsrsRating
): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const nextS =
    s *
    (1 +
      Math.exp(W[8]) *
        (11 - d) *
        Math.pow(s, -W[9]) *
        (Math.exp((1 - r) * W[10]) - 1) *
        hardPenalty *
        easyBonus);
  return Math.max(0.1, nextS);
}

function nextForgetStability(d: number, s: number, r: number): number {
  const nextS =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return Math.max(0.1, Math.min(nextS, s));
}

function shortTermStability(s: number, rating: FsrsRating): number {
  return Math.max(0.1, s * Math.exp(W[17] * (rating - 3 + W[18])));
}

export function createNewFsrsCard(now: Date = new Date()): FsrsCard {
  return {
    due: now.toISOString(),
    stability: 0,
    difficulty: 0,
    elapsed_days: 0,
    scheduled_days: 0,
    reps: 0,
    lapses: 0,
    state: "New",
    last_review: null,
  };
}

export function formatInterval(minutes: number): string {
  if (minutes < 60) {
    return `${Math.max(1, Math.round(minutes))}m`;
  }
  const hours = minutes / 60;
  if (hours < 24) {
    return `${Math.round(hours)}h`;
  }
  const days = hours / 24;
  if (days < 30) {
    return `${Math.round(days)}d`;
  }
  const months = days / 30;
  if (months < 12) {
    return `${months < 10 ? months.toFixed(1).replace(/\.0$/, "") : Math.round(months)}mo`;
  }
  const years = days / 365;
  return `${years.toFixed(1).replace(/\.0$/, "")}y`;
}

export function scheduleFsrs(
  card: FsrsCard,
  rating: FsrsRating,
  now: Date = new Date()
): { card: FsrsCard; intervalMinutes: number } {
  const lastReview = card.last_review ? new Date(card.last_review) : now;
  const elapsedDays = card.state === "New" ? 0 : daysBetween(lastReview, now);

  let next: FsrsCard = {
    ...card,
    elapsed_days: elapsedDays,
    reps: card.reps + 1,
    last_review: now.toISOString(),
  };

  let intervalMinutes = 10;

  if (card.state === "New") {
    const s = initStability(rating);
    const d = initDifficulty(rating);
    next.stability = s;
    next.difficulty = d;

    if (rating === 1) {
      next.state = "Learning";
      next.scheduled_days = 0;
      intervalMinutes = 1;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else if (rating === 2) {
      next.state = "Learning";
      next.scheduled_days = 0;
      intervalMinutes = 5;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else if (rating === 3) {
      next.state = "Learning";
      next.scheduled_days = 0;
      intervalMinutes = 10;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else {
      const ivl = nextInterval(s);
      next.state = "Review";
      next.scheduled_days = ivl;
      intervalMinutes = ivl * 24 * 60;
      next.due = addDays(now, ivl).toISOString();
    }
  } else if (card.state === "Learning" || card.state === "Relearning") {
    const s = shortTermStability(Math.max(0.1, card.stability), rating);
    const d = nextDifficulty(card.difficulty || initDifficulty(3), rating);
    next.stability = s;
    next.difficulty = d;

    if (rating === 1) {
      next.state = card.state;
      next.scheduled_days = 0;
      intervalMinutes = 5;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else if (rating === 2) {
      next.state = card.state;
      next.scheduled_days = 0;
      intervalMinutes = 10;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else if (rating === 3) {
      const ivl = nextInterval(s);
      next.state = "Review";
      next.scheduled_days = ivl;
      intervalMinutes = ivl * 24 * 60;
      next.due = addDays(now, ivl).toISOString();
    } else {
      const goodIvl = nextInterval(s);
      const easyIvl = Math.max(goodIvl + 1, nextInterval(s * 1.3));
      next.state = "Review";
      next.scheduled_days = easyIvl;
      intervalMinutes = easyIvl * 24 * 60;
      next.due = addDays(now, easyIvl).toISOString();
    }
  } else {
    // Review state
    const r = forgettingCurve(elapsedDays, card.stability);
    const d = nextDifficulty(card.difficulty, rating);
    next.difficulty = d;

    if (rating === 1) {
      const s = nextForgetStability(d, card.stability, r);
      next.stability = s;
      next.lapses = card.lapses + 1;
      next.state = "Relearning";
      next.scheduled_days = 0;
      intervalMinutes = 10;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else {
      const s = nextRecallStability(d, card.stability, r, rating);
      next.stability = s;
      let ivl = nextInterval(s);
      if (rating === 2) {
        ivl = Math.max(1, Math.min(ivl, Math.round(card.scheduled_days * 1.2) || 1));
      } else if (rating === 4) {
        ivl = Math.max(ivl + 1, Math.round(ivl * 1.15));
      }
      next.state = "Review";
      next.scheduled_days = ivl;
      intervalMinutes = ivl * 24 * 60;
      next.due = addDays(now, ivl).toISOString();
    }
  }

  return { card: next, intervalMinutes };
}

export function previewFsrsRatings(
  card: FsrsCard,
  now: Date = new Date()
): FsrsScheduleOption[] {
  const labels: Record<FsrsRating, "Again" | "Hard" | "Good" | "Easy"> = {
    1: "Again",
    2: "Hard",
    3: "Good",
    4: "Easy",
  };
  return ([1, 2, 3, 4] as FsrsRating[]).map((rating) => {
    const res = scheduleFsrs(card, rating, now);
    return {
      rating,
      label: labels[rating],
      intervalLabel: formatInterval(res.intervalMinutes),
      card: res.card,
    };
  });
}

export function isFsrsCardDue(card: FsrsCard, now: Date = new Date()): boolean {
  if (card.state === "New") return true;
  return new Date(card.due).getTime() <= now.getTime();
}

export function formatDueRelative(dueIso: string, now: Date = new Date()): string {
  const diffMs = new Date(dueIso).getTime() - now.getTime();
  if (diffMs <= 0) return "Due now";
  const mins = diffMs / (60 * 1000);
  return `in ${formatInterval(mins)}`;
}

export function formatPracticeBadge(card: FsrsCard, now: Date = new Date()): string {
  if (card.state === "New" || !card.last_review) return "Scheduled";
  const diffMs = new Date(card.due).getTime() - now.getTime();
  if (diffMs <= 0) return "Due now";
  return `Due in ${formatInterval(diffMs / (60 * 1000))}`;
}
