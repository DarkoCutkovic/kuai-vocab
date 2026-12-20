/**
 * Faithful Anki FSRS-5 (Free Spaced Repetition Scheduler) implementation
 * with configurable target retention, custom weights, and an in-browser
 * regularized log-loss parameter optimizer.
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

export interface FsrsParams {
  requestRetention: number; // 0.80 .. 0.97 (default 0.90)
  weights: number[]; // 19 FSRS-5 weights
}

export interface FsrsScheduleOption {
  rating: FsrsRating;
  label: "Again" | "Hard" | "Good" | "Easy";
  intervalLabel: string;
  card: FsrsCard;
}

export interface FsrsReviewSample {
  grammarId: number;
  rating: FsrsRating;
  reviewedAt: string;
  elapsedDays?: number;
}

export interface FsrsOptimizationResult {
  weights: number[];
  beforeLoss: number;
  afterLoss: number;
  sampleCount: number;
  improved: boolean;
}

// Grammar-tuned FSRS-5 default parameters:
// Active grammar production needs tighter initial spacing (1d / 3d / 5d),
// gentler stability growth, and a 90-day ceiling instead of Anki's vocab defaults.
export const DEFAULT_FSRS_WEIGHTS: readonly number[] = [
  0.5, 1.0, 2.6, 5.4, 6.2, 0.55, 1.35, 0.01,
  0.95, 0.14, 0.95, 1.75, 0.11, 0.28, 1.9, 0.35,
  1.55, 0.45, 0.55,
];

export const DEFAULT_REQUEST_RETENTION = 0.9;
export const MIN_OPTIMIZE_REVIEWS = 50;
export const MAXIMUM_INTERVAL = 90; // 3-month cap for active grammar recall

export const DEFAULT_FSRS_PARAMS: FsrsParams = {
  requestRetention: DEFAULT_REQUEST_RETENTION,
  weights: [...DEFAULT_FSRS_WEIGHTS],
};

// Valid FSRS-5 parameter bounds (matching fsrs-optimizer)
const WEIGHT_BOUNDS: ReadonlyArray<[number, number]> = [
  [0.01, 100], // w0: init S(Again)
  [0.01, 100], // w1: init S(Hard)
  [0.01, 100], // w2: init S(Good)
  [0.01, 100], // w3: init S(Easy)
  [1.0, 10.0], // w4: init D0
  [0.01, 4.0], // w5: init D slope
  [0.01, 4.0], // w6: D delta
  [0.001, 0.75], // w7: mean reversion
  [0.0, 4.5], // w8: recall S growth
  [0.0, 0.8], // w9: recall S decay
  [0.01, 3.5], // w10: recall R factor
  [0.01, 5.0], // w11: forget S base
  [0.01, 0.25], // w12: forget D power
  [0.01, 0.9], // w13: forget S power
  [0.0, 4.0], // w14: forget R factor
  [0.0, 1.0], // w15: hard penalty
  [1.0, 6.0], // w16: easy bonus
  [0.0, 2.0], // w17: short-term S scale
  [0.0, 2.0], // w18: short-term S offset
];

const FACTOR = 19 / 81;
const DECAY = -0.5;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function resolveParams(params?: Partial<FsrsParams>): FsrsParams {
  const w =
    params?.weights && params.weights.length === 19
      ? params.weights
      : [...DEFAULT_FSRS_WEIGHTS];
  const r = clamp(
    Number(params?.requestRetention ?? DEFAULT_REQUEST_RETENTION) ||
      DEFAULT_REQUEST_RETENTION,
    0.75,
    0.97
  );
  return { requestRetention: r, weights: w };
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

function initStability(rating: FsrsRating, w: number[]): number {
  return Math.max(0.1, w[rating - 1]);
}

function initDifficulty(rating: FsrsRating, w: number[]): number {
  return clamp(w[4] - Math.exp(w[5] * (rating - 1)) + 1, 1, 10);
}

function forgettingCurve(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

function nextInterval(stability: number, requestRetention: number): number {
  const raw = (stability / FACTOR) * (Math.pow(requestRetention, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAXIMUM_INTERVAL);
}

function meanReversion(init: number, current: number, w: number[]): number {
  return w[7] * init + (1 - w[7]) * current;
}

function nextDifficulty(d: number, rating: FsrsRating, w: number[]): number {
  const delta = -w[6] * (rating - 3);
  const nextD = d + delta * ((10 - d) / 9);
  return clamp(meanReversion(initDifficulty(4, w), nextD, w), 1, 10);
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: FsrsRating,
  w: number[]
): number {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  const nextS =
    s *
    (1 +
      Math.exp(w[8]) *
        (11 - d) *
        Math.pow(s, -w[9]) *
        (Math.exp((1 - r) * w[10]) - 1) *
        hardPenalty *
        easyBonus);
  return Math.max(0.1, nextS);
}

function nextForgetStability(d: number, s: number, r: number, w: number[]): number {
  const nextS =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) *
    Math.exp((1 - r) * w[14]);
  return Math.max(0.1, Math.min(nextS, s));
}

function shortTermStability(s: number, rating: FsrsRating, w: number[]): number {
  return Math.max(0.1, s * Math.exp(w[17] * (rating - 3 + w[18])));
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
  now: Date = new Date(),
  params?: Partial<FsrsParams>
): { card: FsrsCard; intervalMinutes: number } {
  const { requestRetention, weights: w } = resolveParams(params);
  const lastReview = card.last_review ? new Date(card.last_review) : now;
  const elapsedDays = card.state === "New" ? 0 : daysBetween(lastReview, now);

  const next: FsrsCard = {
    ...card,
    elapsed_days: elapsedDays,
    reps: card.reps + 1,
    last_review: now.toISOString(),
  };

  let intervalMinutes = 10;

  if (card.state === "New") {
    const s = initStability(rating, w);
    const d = initDifficulty(rating, w);
    next.stability = s;
    next.difficulty = d;

    if (rating === 1) {
      next.state = "Learning";
      next.scheduled_days = 0;
      intervalMinutes = 10;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else {
      const hardIvl = nextInterval(initStability(2, w), requestRetention);
      const goodIvl = Math.max(
        hardIvl + 1,
        nextInterval(initStability(3, w), requestRetention)
      );
      const easyIvl = Math.max(
        goodIvl + 1,
        nextInterval(initStability(4, w), requestRetention)
      );
      const ivl = clamp(
        rating === 2 ? hardIvl : rating === 3 ? goodIvl : easyIvl,
        1,
        MAXIMUM_INTERVAL
      );
      next.state = "Review";
      next.scheduled_days = ivl;
      intervalMinutes = ivl * 24 * 60;
      next.due = addDays(now, ivl).toISOString();
    }
  } else if (card.state === "Learning" || card.state === "Relearning") {
    const s = shortTermStability(Math.max(0.1, card.stability), rating, w);
    const d = nextDifficulty(card.difficulty || initDifficulty(3, w), rating, w);
    next.stability = s;
    next.difficulty = d;

    if (rating === 1) {
      next.state = card.state;
      next.scheduled_days = 0;
      intervalMinutes = 10;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else {
      const baseGood = Math.max(1, nextInterval(s, requestRetention));
      const ivl = clamp(
        rating === 2
          ? 1
          : rating === 3
          ? Math.max(1, baseGood)
          : Math.max(baseGood + 1, nextInterval(s * 1.35, requestRetention)),
        1,
        MAXIMUM_INTERVAL
      );
      next.state = "Review";
      next.scheduled_days = ivl;
      intervalMinutes = ivl * 24 * 60;
      next.due = addDays(now, ivl).toISOString();
    }
  } else {
    // Review state
    const r = forgettingCurve(elapsedDays, card.stability);
    const d = nextDifficulty(card.difficulty, rating, w);
    next.difficulty = d;

    if (rating === 1) {
      const s = nextForgetStability(d, card.stability, r, w);
      next.stability = s;
      next.lapses = card.lapses + 1;
      next.state = "Relearning";
      next.scheduled_days = 0;
      intervalMinutes = 10;
      next.due = addMinutes(now, intervalMinutes).toISOString();
    } else {
      const s = nextRecallStability(d, card.stability, r, rating, w);
      next.stability = s;
      const goodS = nextRecallStability(
        nextDifficulty(card.difficulty, 3, w),
        card.stability,
        r,
        3,
        w
      );
      const goodIvl = clamp(
        Math.max(card.scheduled_days + 1, nextInterval(goodS, requestRetention)),
        1,
        MAXIMUM_INTERVAL
      );
      let ivl = nextInterval(s, requestRetention);
      if (rating === 2) {
        const hardCap = Math.max(1, Math.min(goodIvl - 1, Math.round(card.scheduled_days * 1.2) || 1));
        ivl = clamp(Math.min(ivl, hardCap), 1, MAXIMUM_INTERVAL);
      } else if (rating === 3) {
        ivl = goodIvl;
      } else if (rating === 4) {
        ivl = clamp(Math.max(goodIvl + 1, ivl), 1, MAXIMUM_INTERVAL);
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
  now: Date = new Date(),
  params?: Partial<FsrsParams>
): FsrsScheduleOption[] {
  const labels: Record<FsrsRating, "Again" | "Hard" | "Good" | "Easy"> = {
    1: "Again",
    2: "Hard",
    3: "Good",
    4: "Easy",
  };
  return ([1, 2, 3, 4] as FsrsRating[]).map((rating) => {
    const res = scheduleFsrs(card, rating, now, params);
    return {
      rating,
      label: labels[rating],
      intervalLabel:
        rating === 1 ? "This session" : formatInterval(res.intervalMinutes),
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

/**
 * Evaluate regularized binary cross-entropy log-loss of FSRS-5 weights
 * over chronological per-card review sequences.
 */
function evaluateSequenceLoss(
  sequences: Array<Array<{ rating: FsrsRating; deltaDays: number }>>,
  w: number[],
  l2Lambda: number
): { dataLoss: number; totalLoss: number; count: number } {
  let lossSum = 0;
  let count = 0;

  for (const seq of sequences) {
    if (seq.length < 2) continue;
    let s = initStability(seq[0].rating, w);
    let d = initDifficulty(seq[0].rating, w);

    for (let i = 1; i < seq.length; i++) {
      const { rating, deltaDays } = seq[i];
      if (deltaDays >= 0.0005) {
        const p = clamp(forgettingCurve(deltaDays, s), 1e-6, 1 - 1e-6);
        const y = rating === 1 ? 0 : 1;
        lossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
        count += 1;
      }

      if (deltaDays < 0.5) {
        s = shortTermStability(s, rating, w);
        d = nextDifficulty(d, rating, w);
      } else {
        const r = forgettingCurve(deltaDays, s);
        d = nextDifficulty(d, rating, w);
        s =
          rating === 1
            ? nextForgetStability(d, s, r, w)
            : nextRecallStability(d, s, r, rating, w);
      }
    }
  }

  const dataLoss = count > 0 ? lossSum / count : 0;
  let reg = 0;
  for (let i = 0; i < 19; i++) {
    const diff = w[i] - DEFAULT_FSRS_WEIGHTS[i];
    reg += diff * diff;
  }
  return { dataLoss, totalLoss: dataLoss + l2Lambda * reg, count };
}

/**
 * Personal FSRS-5 parameter optimizer (Adam with finite-difference gradients
 * and L2 shrinkage toward Anki's default weights to prevent overfitting).
 */
export function optimizeFsrsWeights(
  reviewLog: FsrsReviewSample[],
  initialWeights?: number[]
): FsrsOptimizationResult {
  // Build per-card chronological sequences
  const byCard = new Map<number, FsrsReviewSample[]>();
  for (const entry of reviewLog) {
    const arr = byCard.get(entry.grammarId) || [];
    arr.push(entry);
    byCard.set(entry.grammarId, arr);
  }

  const sequences: Array<Array<{ rating: FsrsRating; deltaDays: number }>> = [];
  for (const list of byCard.values()) {
    list.sort(
      (a, b) => new Date(a.reviewedAt).getTime() - new Date(b.reviewedAt).getTime()
    );
    const seq: Array<{ rating: FsrsRating; deltaDays: number }> = [];
    for (let i = 0; i < list.length; i++) {
      const prevTs = i > 0 ? new Date(list[i - 1].reviewedAt).getTime() : 0;
      const curTs = new Date(list[i].reviewedAt).getTime();
      const deltaDays =
        i === 0
          ? 0
          : typeof list[i].elapsedDays === "number" && list[i].elapsedDays! >= 0
          ? list[i].elapsedDays!
          : Math.max(0, (curTs - prevTs) / (24 * 60 * 60 * 1000));
      seq.push({ rating: list[i].rating, deltaDays });
    }
    if (seq.length >= 2) sequences.push(seq);
  }

  const startW =
    initialWeights && initialWeights.length === 19
      ? [...initialWeights]
      : [...DEFAULT_FSRS_WEIGHTS];

  // Stronger regularization when sample count is modest, relaxing as reviews grow
  const probe = evaluateSequenceLoss(sequences, startW, 0);
  if (probe.count < 5) {
    return {
      weights: startW,
      beforeLoss: probe.dataLoss,
      afterLoss: probe.dataLoss,
      sampleCount: probe.count,
      improved: false,
    };
  }

  const l2Lambda = Math.max(0.0005, 0.08 / Math.sqrt(probe.count));
  const w = [...startW];
  let bestW = [...startW];
  let bestObj = evaluateSequenceLoss(sequences, startW, l2Lambda).totalLoss;

  // Adam optimizer over 40 iterations
  const m = new Array(19).fill(0);
  const v = new Array(19).fill(0);
  const lr = 0.04;
  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;

  for (let iter = 1; iter <= 40; iter++) {
    const grads = new Array(19).fill(0);
    for (let j = 0; j < 19; j++) {
      const [lo, hi] = WEIGHT_BOUNDS[j];
      const step = Math.max(1e-4, Math.abs(w[j]) * 1e-3);
      const orig = w[j];
      w[j] = clamp(orig + step, lo, hi);
      const fPlus = evaluateSequenceLoss(sequences, w, l2Lambda).totalLoss;
      w[j] = clamp(orig - step, lo, hi);
      const fMinus = evaluateSequenceLoss(sequences, w, l2Lambda).totalLoss;
      w[j] = orig;
      const denom = Math.max(1e-6, clamp(orig + step, lo, hi) - clamp(orig - step, lo, hi));
      grads[j] = (fPlus - fMinus) / denom;
    }

    for (let j = 0; j < 19; j++) {
      const [lo, hi] = WEIGHT_BOUNDS[j];
      m[j] = beta1 * m[j] + (1 - beta1) * grads[j];
      v[j] = beta2 * v[j] + (1 - beta2) * grads[j] * grads[j];
      const mHat = m[j] / (1 - Math.pow(beta1, iter));
      const vHat = v[j] / (1 - Math.pow(beta2, iter));
      w[j] = clamp(w[j] - (lr * mHat) / (Math.sqrt(vHat) + eps), lo, hi);
    }

    // Keep initial stabilities monotonic: w0 <= w1 <= w2 <= w3
    w[1] = Math.max(w[0], w[1]);
    w[2] = Math.max(w[1], w[2]);
    w[3] = Math.max(w[2], w[3]);

    const curObj = evaluateSequenceLoss(sequences, w, l2Lambda).totalLoss;
    if (curObj < bestObj) {
      bestObj = curObj;
      bestW = [...w];
    }
  }

  const afterData = evaluateSequenceLoss(sequences, bestW, 0).dataLoss;
  const roundedW = bestW.map((x) => Number(x.toFixed(5)));
  const improved = afterData < probe.dataLoss - 1e-4;

  return {
    weights: improved ? roundedW : startW,
    beforeLoss: probe.dataLoss,
    afterLoss: improved ? afterData : probe.dataLoss,
    sampleCount: probe.count,
    improved,
  };
}
