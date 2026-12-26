import type { User } from "@supabase/supabase-js";
import {
  BarChart3,
  Check,
  Cloud,
  Loader2,
  LogOut,
  RefreshCw,
  Target,
  Trophy,
  User as UserIcon,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import {
  getDisplayNameFromUser,
  getSupabaseClient,
  loadGameStats,
  type GameStats,
} from "../supabaseSync";

const CATEGORY_LABELS: Record<string, string> = {
  provinces: "Provinces",
  cities: "Cities",
  beijing_map: "Beijing Map",
  beijing_subway: "Beijing Subway",
  pin_the_dish: "Pin the Dish",
  history: "History",
  culture: "Culture",
  politics: "Politics",
  pop_culture: "Pop Culture",
  vocab: "Vocab",
  higher_lower: "Higher or Lower",
  estimating: "Estimating",
  rank_it: "Rank It!",
  double_or_nothing: "Double or Nothing",
  real_or_bs: "Real or BS?",
};

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  supabaseReady: boolean;
  syncStatus: "idle" | "syncing" | "synced" | "error";
  lastSyncedAt: string | null;
  onSyncNow: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AccountModal({
  open,
  onClose,
  user,
  supabaseReady,
  syncStatus,
  lastSyncedAt,
  onSyncNow,
  onSignOut,
}: AccountModalProps) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [stats, setStats] = useState<GameStats>(() => loadGameStats());

  useEffect(() => {
    if (open) {
      setError("");
      setNotice("");
      setStats(loadGameStats());
    }
  }, [open, user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    const client = await getSupabaseClient();
    if (!client) {
      setError("Cloud accounts are not configured on this server yet.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const cleanName = displayName.trim() || email.split("@")[0] || "Learner";
        const { data, error: err } = await client.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { display_name: cleanName },
          },
        });
        if (err) throw err;
        if (data.session) {
          onClose();
        } else {
          setNotice(
            "Account created! Check your email inbox to confirm your address, then sign in."
          );
          setMode("signin");
        }
      } else {
        const { error: err } = await client.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (err) throw err;
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  };

  const nameLabel = getDisplayNameFromUser(user);
  const initial = (nameLabel || "U").slice(0, 1).toUpperCase();
  const formattedSync = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="geo-browse-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            className="geo-browse-modal account-modal-card"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="geo-browse-head">
              <div className="geo-panel-head">
                <UserIcon size={18} style={{ color: "var(--accent)" }} />
                <h2>{user ? "Account & Cloud Sync" : "Sign In"}</h2>
              </div>
              <button
                type="button"
                className="icon-btn pressable"
                onClick={onClose}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            {!supabaseReady ? (
              <div className="account-body">
                <p className="account-sub">
                  Cloud accounts are not configured yet. Add{" "}
                  <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code>{" "}
                  to your environment variables to enable cross-device sync.
                </p>
              </div>
            ) : user ? (
              <div className="account-body">
                <div className="account-profile-row">
                  <div className="account-avatar">{initial}</div>
                  <div className="account-profile-meta">
                    <strong>{nameLabel}</strong>
                    <span>{user.email}</span>
                  </div>
                  <span
                    className={`account-sync-pill${
                      syncStatus === "synced" ? " is-ok" : ""
                    }`}
                  >
                    {syncStatus === "syncing" ? (
                      <>
                        <Loader2 size={12} className="spin" />
                        <span>Syncing…</span>
                      </>
                    ) : (
                      <>
                        <Cloud size={12} />
                        <span>
                          {formattedSync ? `Synced ${formattedSync}` : "Synced"}
                        </span>
                      </>
                    )}
                  </span>
                </div>

                {(() => {
                  const winRate =
                    stats.gamesPlayed > 0
                      ? Math.round((stats.wins / stats.gamesPlayed) * 100)
                      : 0;
                  const overallAvgPerRound =
                    stats.totalRounds > 0
                      ? Math.round(stats.totalPoints / stats.totalRounds)
                      : 0;
                  const overallPct =
                    stats.totalRounds > 0
                      ? Math.round(
                          (stats.totalPoints / (stats.totalRounds * 5000)) * 100
                        )
                      : 0;
                  const roundBuckets = Object.values(stats.bestByRounds).sort(
                    (a, b) => a.rounds - b.rounds
                  );
                  const categoryRows = Object.entries(stats.categories)
                    .map(([key, cs]) => {
                      const avgPts =
                        cs.rounds > 0 ? Math.round(cs.points / cs.rounds) : 0;
                      const pct =
                        cs.maxPoints > 0
                          ? Math.round((cs.points / cs.maxPoints) * 100)
                          : 0;
                      return {
                        key,
                        label: CATEGORY_LABELS[key] || key,
                        rounds: cs.rounds,
                        avgPts,
                        pct,
                      };
                    })
                    .sort((a, b) => b.pct - a.pct || b.rounds - a.rounds);

                  return (
                    <>
                      <div className="account-stats-grid">
                        <div className="account-stat-box">
                          <span className="account-stat-label">
                            <Trophy size={12} /> Multiplayer
                          </span>
                          <strong>{stats.gamesPlayed}</strong>
                          <span className="account-stat-sub">
                            {stats.wins} {stats.wins === 1 ? "win" : "wins"} ·{" "}
                            {winRate}% win rate
                          </span>
                        </div>
                        <div className="account-stat-box">
                          <span className="account-stat-label">
                            <Target size={12} /> Best Pace
                          </span>
                          <strong>
                            {stats.bestAvgPerRound > 0
                              ? `${stats.bestAvgPerRound.toLocaleString()}`
                              : "—"}
                          </strong>
                          <span className="account-stat-sub">
                            {stats.bestAvgPerRound > 0
                              ? `pts/rd · ${stats.bestPct}% best`
                              : "No multiplayer games yet"}
                          </span>
                        </div>
                        <div className="account-stat-box">
                          <span className="account-stat-label">
                            <BarChart3 size={12} /> Overall Avg
                          </span>
                          <strong>
                            {stats.totalRounds > 0
                              ? overallAvgPerRound.toLocaleString()
                              : "—"}
                          </strong>
                          <span className="account-stat-sub">
                            {stats.totalRounds > 0
                              ? `pts/rd (${overallPct}%) · ${stats.totalRounds} rds`
                              : "Play 2+ player rounds"}
                          </span>
                        </div>
                        <div className="account-stat-box">
                          <span className="account-stat-label">Total Pts</span>
                          <strong>{stats.totalPoints.toLocaleString()}</strong>
                          <span className="account-stat-sub">
                            2+ player matches only
                          </span>
                        </div>
                      </div>

                      {roundBuckets.length > 0 && (
                        <div className="account-section-card">
                          <div className="account-section-head">
                            <span>Best Score by Match Length</span>
                            <span className="account-section-hint">
                              Normalized by rounds
                            </span>
                          </div>
                          <div className="account-rounds-list">
                            {roundBuckets.map((b) => (
                              <div key={b.rounds} className="account-round-pill">
                                <span className="account-round-tag">
                                  {b.rounds} {b.rounds === 1 ? "rd" : "rds"}
                                </span>
                                <strong>{b.bestScore.toLocaleString()}</strong>
                                <span className="account-round-pct">
                                  {b.bestPct}%
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="account-section-card">
                        <div className="account-section-head">
                          <span>Category Mastery</span>
                          <span className="account-section-hint">
                            Avg score per round
                          </span>
                        </div>
                        {categoryRows.length > 0 ? (
                          <div className="account-cat-list">
                            {categoryRows.map((cat) => {
                              const barWidth = Math.max(
                                0,
                                Math.min(100, cat.pct)
                              );
                              const tierClass =
                                cat.pct >= 75
                                  ? "is-strong"
                                  : cat.pct >= 45
                                  ? "is-mid"
                                  : "is-weak";
                              return (
                                <div key={cat.key} className="account-cat-row">
                                  <div className="account-cat-top">
                                    <span className="account-cat-name">
                                      {cat.label}
                                    </span>
                                    <span className="account-cat-meta">
                                      <strong>{cat.pct}%</strong> ·{" "}
                                      {cat.avgPts.toLocaleString()}/rd ·{" "}
                                      {cat.rounds}{" "}
                                      {cat.rounds === 1 ? "rd" : "rds"}
                                    </span>
                                  </div>
                                  <div className="account-cat-bar">
                                    <div
                                      className={`account-cat-fill ${tierClass}`}
                                      style={{ width: `${barWidth}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="account-empty-hint">
                            Finish a multiplayer match (2+ players) to unlock
                            category accuracy and per-round-length high scores.
                          </p>
                        )}
                      </div>
                    </>
                  );
                })()}

                <p className="account-sub">
                  Automatically syncs your FSRS grammar progress, My Mindmap,
                  Anki deck settings, and Play &amp; Learn stats across PC,
                  iPhone, and iPad.
                </p>

                <div className="account-actions">
                  <button
                    type="button"
                    className="deck-save-btn pressable"
                    disabled={syncStatus === "syncing"}
                    onClick={() => void onSyncNow()}
                  >
                    {syncStatus === "syncing" ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    <span>Sync Now</span>
                  </button>
                  <button
                    type="button"
                    className="practice-tool-btn pressable"
                    onClick={() => void onSignOut()}
                  >
                    <LogOut size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            ) : (
              <form className="account-body" onSubmit={handleAuthSubmit}>
                <div className="account-seg">
                  <button
                    type="button"
                    className={`account-seg-btn${
                      mode === "signin" ? " active" : ""
                    }`}
                    onClick={() => {
                      setMode("signin");
                      setError("");
                      setNotice("");
                    }}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    className={`account-seg-btn${
                      mode === "signup" ? " active" : ""
                    }`}
                    onClick={() => {
                      setMode("signup");
                      setError("");
                      setNotice("");
                    }}
                  >
                    Create Account
                  </button>
                </div>

                <p className="account-sub">
                  Sync your FSRS grammar progress, My Mindmap, and Play &amp;
                  Learn stats across all your devices. Guests can still play
                  without signing in.
                </p>

                {error && <div className="grammar-error-box">{error}</div>}
                {notice && (
                  <div className="account-notice-box">
                    <Check size={14} />
                    <span>{notice}</span>
                  </div>
                )}

                {mode === "signup" && (
                  <label className="conv-field-label">
                    <span>Display Name</span>
                    <input
                      type="text"
                      className="field-input-sm"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Darko"
                      maxLength={24}
                    />
                  </label>
                )}

                <label className="conv-field-label">
                  <span>Email</span>
                  <input
                    type="email"
                    className="field-input-sm"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                    autoComplete="email"
                  />
                </label>

                <label className="conv-field-label">
                  <span>Password</span>
                  <input
                    type="password"
                    className="field-input-sm"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    minLength={6}
                    required
                    autoComplete={
                      mode === "signup" ? "new-password" : "current-password"
                    }
                  />
                </label>

                <button
                  type="submit"
                  className="practice-hero-btn pressable"
                  disabled={busy}
                  style={{ marginTop: "0.25rem" }}
                >
                  {busy ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <UserIcon size={15} />
                  )}
                  <span>
                    {mode === "signup" ? "Create Account" : "Sign In"}
                  </span>
                </button>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
