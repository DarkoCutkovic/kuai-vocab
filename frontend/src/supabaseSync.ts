import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

export const GAME_STATS_STORAGE_KEY = "kuai-vocab:game-stats-v1";

export interface CategoryStat {
  rounds: number;
  points: number;
  maxPoints: number;
}

export interface RoundBucketBest {
  rounds: number;
  bestScore: number;
  bestPct: number;
  games: number;
}

export interface GameStats {
  gamesPlayed: number;
  wins: number;
  totalPoints: number;
  totalRounds: number;
  bestScore: number;
  bestAvgPerRound: number;
  bestPct: number;
  bestByRounds: Record<string, RoundBucketBest>;
  categories: Record<string, CategoryStat>;
}

export interface RecordGameResultInput {
  score: number;
  won: boolean;
  rounds: number;
  playerCount: number;
  categoryStats?: Record<
    string,
    { rounds: number; points: number; max_points: number }
  >;
}

export const SYNCED_STORAGE_KEYS = [
  "kuai-vocab:practice-deck-v1",
  "kuai-vocab:my-mindmap-v1",
  "kuai-vocab:grammar-starred",
  "kuai-vocab:grammar-overrides",
  "kuai-vocab:custom-grammar-v1",
  "kuai-vocab:deck-name",
  "kuai-vocab:card-direction",
  "kuai-vocab:conv-partner-v1",
  "kuai-vocab:conv-archive-v1",
  "kuai-vocab:geo-player-name",
  GAME_STATS_STORAGE_KEY,
] as const;

let cachedClient: SupabaseClient | null = null;
let clientPromise: Promise<SupabaseClient | null> | null = null;

function cleanSupabaseUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (u.endsWith("/rest/v1")) u = u.slice(0, -"/rest/v1".length);
  if (u.endsWith("/auth/v1")) u = u.slice(0, -"/auth/v1".length);
  return u;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (cachedClient) return cachedClient;
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    const env =
      (import.meta as unknown as { env?: Record<string, string | undefined> })
        .env || {};
    let url = cleanSupabaseUrl(env.VITE_SUPABASE_URL || "");
    let key = (env.VITE_SUPABASE_ANON_KEY || "").trim();

    if (!url || !key) {
      try {
        const res = await fetch("/api/config");
        if (res.ok) {
          const cfg = await res.json();
          if (cfg.supabase_url) url = cleanSupabaseUrl(String(cfg.supabase_url));
          if (cfg.supabase_anon_key) key = String(cfg.supabase_anon_key).trim();
        }
      } catch {
        // ignore network error
      }
    }

    if (!url || !key) return null;
    cachedClient = createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    return cachedClient;
  })();

  return clientPromise;
}

function emptyGameStats(): GameStats {
  return {
    gamesPlayed: 0,
    wins: 0,
    totalPoints: 0,
    totalRounds: 0,
    bestScore: 0,
    bestAvgPerRound: 0,
    bestPct: 0,
    bestByRounds: {},
    categories: {},
  };
}

export function loadGameStats(): GameStats {
  try {
    const raw = window.localStorage.getItem(GAME_STATS_STORAGE_KEY);
    if (!raw) return emptyGameStats();
    const parsed = JSON.parse(raw);
    const bestByRounds: Record<string, RoundBucketBest> = {};
    if (parsed.bestByRounds && typeof parsed.bestByRounds === "object") {
      for (const [k, v] of Object.entries(parsed.bestByRounds)) {
        if (v && typeof v === "object") {
          const item = v as Record<string, unknown>;
          const rds = Math.max(1, Number(item.rounds) || Number(k) || 1);
          bestByRounds[String(rds)] = {
            rounds: rds,
            bestScore: Number(item.bestScore) || 0,
            bestPct: Number(item.bestPct) || 0,
            games: Math.max(1, Number(item.games) || 1),
          };
        }
      }
    }
    const categories: Record<string, CategoryStat> = {};
    if (parsed.categories && typeof parsed.categories === "object") {
      for (const [k, v] of Object.entries(parsed.categories)) {
        if (v && typeof v === "object") {
          const item = v as Record<string, unknown>;
          const rds = Number(item.rounds) || 0;
          if (rds > 0) {
            categories[k] = {
              rounds: rds,
              points: Number(item.points) || 0,
              maxPoints: Number(item.maxPoints) || rds * 5000,
            };
          }
        }
      }
    }
    return {
      gamesPlayed: Number(parsed.gamesPlayed) || 0,
      wins: Number(parsed.wins) || 0,
      totalPoints: Number(parsed.totalPoints) || 0,
      totalRounds: Number(parsed.totalRounds) || 0,
      bestScore: Number(parsed.bestScore) || 0,
      bestAvgPerRound: Number(parsed.bestAvgPerRound) || 0,
      bestPct: Number(parsed.bestPct) || 0,
      bestByRounds,
      categories,
    };
  } catch {
    return emptyGameStats();
  }
}

export function recordGameResult(input: RecordGameResultInput): GameStats {
  const cur = loadGameStats();
  const rounds = Math.max(0, Math.round(input.rounds));
  // Only multiplayer rounds (2+ players) count toward statistics
  if (input.playerCount <= 1 || rounds <= 0) {
    return cur;
  }

  const cleanScore = Math.round(input.score);
  const maxPossible = rounds * 5000;
  const avgPerRound = Math.round(cleanScore / rounds);
  const pct = maxPossible > 0 ? Math.round((cleanScore / maxPossible) * 100) : 0;

  const nextBestByRounds: Record<string, RoundBucketBest> = {
    ...cur.bestByRounds,
  };
  const bucketKey = String(rounds);
  const prevBucket = nextBestByRounds[bucketKey];
  if (!prevBucket) {
    nextBestByRounds[bucketKey] = {
      rounds,
      bestScore: cleanScore,
      bestPct: pct,
      games: 1,
    };
  } else {
    nextBestByRounds[bucketKey] = {
      rounds,
      bestScore: Math.max(prevBucket.bestScore, cleanScore),
      bestPct: Math.max(prevBucket.bestPct, pct),
      games: prevBucket.games + 1,
    };
  }

  const nextCategories: Record<string, CategoryStat> = { ...cur.categories };
  if (input.categoryStats) {
    for (const [catKey, cs] of Object.entries(input.categoryStats)) {
      const addRounds = Math.max(0, Math.round(cs.rounds || 0));
      if (addRounds <= 0) continue;
      const prev = nextCategories[catKey] || {
        rounds: 0,
        points: 0,
        maxPoints: 0,
      };
      nextCategories[catKey] = {
        rounds: prev.rounds + addRounds,
        points: prev.points + Math.round(cs.points || 0),
        maxPoints: prev.maxPoints + Math.max(addRounds * 5000, Math.round(cs.max_points || 0)),
      };
    }
  }

  const next: GameStats = {
    gamesPlayed: cur.gamesPlayed + 1,
    wins: cur.wins + (input.won ? 1 : 0),
    totalPoints: cur.totalPoints + Math.max(0, cleanScore),
    totalRounds: cur.totalRounds + rounds,
    bestScore: Math.max(cur.bestScore, cleanScore),
    bestAvgPerRound: Math.max(cur.bestAvgPerRound, avgPerRound),
    bestPct: Math.max(cur.bestPct, pct),
    bestByRounds: nextBestByRounds,
    categories: nextCategories,
  };
  try {
    window.localStorage.setItem(GAME_STATS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  notifyCloudSyncDirty();
  return next;
}

export function collectLocalSnapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of SYNCED_STORAGE_KEYS) {
    try {
      const val = window.localStorage.getItem(k);
      if (val !== null) out[k] = val;
    } catch {
      // ignore
    }
  }
  return out;
}

export function applyCloudSnapshot(data: Record<string, unknown>): boolean {
  let changed = false;
  for (const k of SYNCED_STORAGE_KEYS) {
    const val = data[k];
    if (typeof val === "string") {
      try {
        const cur = window.localStorage.getItem(k);
        if (cur !== val) {
          window.localStorage.setItem(k, val);
          changed = true;
        }
      } catch {
        // ignore
      }
    }
  }
  return changed;
}

export function notifyCloudSyncDirty(): void {
  window.dispatchEvent(new CustomEvent("kuai:sync-dirty"));
}

export function getDisplayNameFromUser(user: User | null): string {
  if (!user) return "";
  const metaName =
    (user.user_metadata?.display_name as string | undefined) ||
    (user.user_metadata?.full_name as string | undefined) ||
    "";
  if (metaName.trim()) return metaName.trim();
  if (user.email) return user.email.split("@")[0];
  return "Learner";
}

export async function pushUserStateToCloud(
  client: SupabaseClient,
  user: User
): Promise<{ ok: boolean; updatedAt?: string; error?: string }> {
  const snapshot = collectLocalSnapshot();
  const displayName = getDisplayNameFromUser(user);
  const nowIso = new Date().toISOString();
  const { error } = await client.from("user_state").upsert(
    {
      user_id: user.id,
      display_name: displayName,
      data: snapshot,
      updated_at: nowIso,
    },
    { onConflict: "user_id" }
  );
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true, updatedAt: nowIso };
}

export async function pullUserStateFromCloud(
  client: SupabaseClient,
  user: User
): Promise<{
  hydrated: boolean;
  updatedAt?: string;
  error?: string;
}> {
  const { data, error } = await client
    .from("user_state")
    .select("data, display_name, updated_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return { hydrated: false, error: error.message };
  }

  if (data && data.data && typeof data.data === "object" && Object.keys(data.data).length > 0) {
    const changed = applyCloudSnapshot(data.data as Record<string, unknown>);
    // Also pre-fill geo player name from display_name if not set
    if (
      data.display_name &&
      !window.localStorage.getItem("kuai-vocab:geo-player-name")
    ) {
      try {
        window.localStorage.setItem(
          "kuai-vocab:geo-player-name",
          String(data.display_name)
        );
      } catch {
        // ignore
      }
    }
    return { hydrated: changed, updatedAt: data.updated_at || undefined };
  }

  // Brand-new cloud account: seed it with the user's existing local data so nothing is lost
  const pushed = await pushUserStateToCloud(client, user);
  return { hydrated: false, updatedAt: pushed.updatedAt, error: pushed.error };
}
