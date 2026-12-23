import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

export const GAME_STATS_STORAGE_KEY = "kuai-vocab:game-stats-v1";

export interface GameStats {
  gamesPlayed: number;
  wins: number;
  totalPoints: number;
  bestScore: number;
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

export function loadGameStats(): GameStats {
  try {
    const raw = window.localStorage.getItem(GAME_STATS_STORAGE_KEY);
    if (!raw) return { gamesPlayed: 0, wins: 0, totalPoints: 0, bestScore: 0 };
    const parsed = JSON.parse(raw);
    return {
      gamesPlayed: Number(parsed.gamesPlayed) || 0,
      wins: Number(parsed.wins) || 0,
      totalPoints: Number(parsed.totalPoints) || 0,
      bestScore: Number(parsed.bestScore) || 0,
    };
  } catch {
    return { gamesPlayed: 0, wins: 0, totalPoints: 0, bestScore: 0 };
  }
}

export function recordGameResult(score: number, won: boolean): GameStats {
  const cur = loadGameStats();
  const next: GameStats = {
    gamesPlayed: cur.gamesPlayed + 1,
    wins: cur.wins + (won ? 1 : 0),
    totalPoints: cur.totalPoints + Math.max(0, Math.round(score)),
    bestScore: Math.max(cur.bestScore, Math.round(score)),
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
