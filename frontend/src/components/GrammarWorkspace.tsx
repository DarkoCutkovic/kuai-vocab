import {
  Check,
  ChevronRight,
  List,
  Loader2,
  Network,
  Plus,
  Search,
  Star,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { fetchGrammarPoints, fetchGrammarSummary } from "../api";
import { formatPracticeBadge } from "../fsrs";
import type { PracticeCardEntry } from "../practiceStore";
import type { AiSettings, GrammarPoint, GrammarSummary } from "../types";
import { AddGrammarModal } from "./AddGrammarModal";
import { GrammarDetailSheet } from "./GrammarDetailSheet";
import { GrammarMindmap } from "./GrammarMindmap";

type GrammarViewMode = "mindmap" | "list";

const HSK_LEVELS = ["ALL", "HSK1", "HSK2", "HSK3", "HSK4", "HSK5", "HSK6", "HSK7-9", "Additional"];
const STARRED_STORAGE_KEY = "kuai-vocab:grammar-starred";
const OVERRIDES_STORAGE_KEY = "kuai-vocab:grammar-overrides";
export const CUSTOM_GRAMMAR_STORAGE_KEY = "kuai-vocab:custom-grammar-v1";

export function loadCustomGrammarPoints(): GrammarPoint[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_GRAMMAR_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function loadGrammarOverrides(): Record<number, GrammarPoint> {
  try {
    const raw = window.localStorage.getItem(OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

interface GrammarWorkspaceProps {
  aiSettings: AiSettings;
  practiceCards: Record<number, PracticeCardEntry>;
  onTogglePractice: (id: number) => void;
}

function loadStarredIds(): Set<number> {
  try {
    const raw = window.localStorage.getItem(STARRED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return new Set(arr.filter((x) => typeof x === "number"));
    }
  } catch {
    // ignore
  }
  return new Set();
}

export function GrammarWorkspace({
  aiSettings,
  practiceCards,
  onTogglePractice,
}: GrammarWorkspaceProps) {
  const [viewMode, setViewMode] = useState<GrammarViewMode>("mindmap");
  const [summary, setSummary] = useState<GrammarSummary | null>(null);
  const [allPoints, setAllPoints] = useState<GrammarPoint[]>([]);
  const [overrides, setOverrides] = useState<Record<number, GrammarPoint>>(loadGrammarOverrides);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [level, setLevel] = useState<string>("ALL");
  const [starredOnly, setStarredOnly] = useState(false);
  const [starredIds, setStarredIds] = useState<Set<number>>(loadStarredIds);
  const [clusterFilter, setClusterFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");

  const [focusedClusterId, setFocusedClusterId] = useState<string | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<GrammarPoint | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STARRED_STORAGE_KEY,
        JSON.stringify(Array.from(starredIds))
      );
    } catch {
      // ignore
    }
  }, [starredIds]);

  const toggleStar = (id: number) => {
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const [sum, pts] = await Promise.all([
          fetchGrammarSummary(),
          fetchGrammarPoints(),
        ]);
        if (!cancelled) {
          setSummary(sum);
          const savedOverrides = loadGrammarOverrides();
          const customPts = loadCustomGrammarPoints();
          const merged = [
            ...customPts.map((p) => savedOverrides[p.id] || p),
            ...pts.map((p) => savedOverrides[p.id] || p),
          ];
          setAllPoints(merged);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load grammar database");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    const handleUpdatePoint = (updated: GrammarPoint) => {
    setAllPoints((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setSelectedPoint(updated);
    setOverrides((prev) => {
      const next = { ...prev, [updated.id]: updated };
      try {
        window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Suppress unused variable warning for overrides state
  void overrides;

  return () => {
      cancelled = true;
    };
  }, []);

  const filteredPoints = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allPoints.filter((p) => {
      if (level !== "ALL" && p.hsk_level !== level) return false;
      if (starredOnly && !starredIds.has(p.id)) return false;
      if (viewMode === "list" && clusterFilter !== "ALL" && p.cluster_id !== clusterFilter) {
        return false;
      }
      if (q) {
        const haystack = [
          p.pattern,
          p.short_title,
          p.subcategory,
          p.cluster_name,
          p.when_to_use,
          p.how_to_use,
          ...p.examples.flatMap((e) => [e.zh, e.en, e.pinyin]),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [allPoints, level, starredOnly, starredIds, clusterFilter, viewMode, search]);

  const handleUpdatePoint = (updated: GrammarPoint) => {
    setAllPoints((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setSelectedPoint(updated);
    setOverrides((prev) => {
      const next = { ...prev, [updated.id]: updated };
      try {
        window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Suppress unused variable warning for overrides state
  void overrides;

  const handleAddCustomGrammar = (draft: GrammarPoint, alsoAddToPractice: boolean) => {
    const existingCustom = loadCustomGrammarPoints();
    const maxId = existingCustom.reduce((m, p) => Math.max(m, p.id), 10000);
    const saved: GrammarPoint = {
      ...draft,
      id: maxId + 1,
      hsk_level: "Additional",
      hsk_order: 8,
    };
    const nextCustom = [saved, ...existingCustom];
    try {
      window.localStorage.setItem(CUSTOM_GRAMMAR_STORAGE_KEY, JSON.stringify(nextCustom));
    } catch {
      // ignore
    }
    setAllPoints((prev) => [saved, ...prev]);
    if (alsoAddToPractice) {
      onTogglePractice(saved.id);
    }
  };

  return (
    <div className="grammar-workspace">
      <div className="grammar-hero">
        <div>
          <h1 className="hero-title">HSK Grammar Map</h1>
          <p className="hero-subtitle">
            All {allPoints.length || summary?.total || 593} grammar points clustered by
            level and topic — with clear rules and diverse examples.
          </p>
        </div>

        <div className="grammar-hero-actions">
          <button
            type="button"
            className="add-grammar-btn pressable"
            onClick={() => setAddModalOpen(true)}
          >
            <Plus size={15} strokeWidth={2.5} />
            <span>Add Grammar</span>
          </button>

          {/* Segmented View Switcher: Mindmap | List */}
          <div className="mode-segmented grammar-view-toggle" role="tablist" aria-label="Grammar view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "mindmap"}
            className={`mode-tab${viewMode === "mindmap" ? " active" : ""}`}
            onClick={() => setViewMode("mindmap")}
          >
            {viewMode === "mindmap" && (
              <motion.span
                layoutId="grammar-view-pill"
                className="mode-pill-bg"
                transition={{ type: "spring", bounce: 0, duration: 0.3 }}
              />
            )}
            <Network size={14} />
            <span>Mindmap</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "list"}
            className={`mode-tab${viewMode === "list" ? " active" : ""}`}
            onClick={() => setViewMode("list")}
          >
            {viewMode === "list" && (
              <motion.span
                layoutId="grammar-view-pill"
                className="mode-pill-bg"
                transition={{ type: "spring", bounce: 0, duration: 0.3 }}
              />
            )}
            <List size={14} />
            <span>List</span>
          </button>
        </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="grammar-filters-card">
        <div className="grammar-filter-row">
          <div className="level-pills" role="radiogroup" aria-label="HSK Level">
            {HSK_LEVELS.map((lv) => (
              <button
                key={lv}
                type="button"
                role="radio"
                aria-checked={level === lv}
                className={`filter-pill pressable${level === lv ? " active" : ""}`}
                onClick={() => setLevel(lv)}
              >
                {lv === "ALL" ? "All Levels" : lv}
              </button>
            ))}
          </div>

          <div className="grammar-search-wrap">
            <Search size={14} className="grammar-search-icon" />
            <input
              type="text"
              className="grammar-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search pattern, English rule, or example…"
              aria-label="Search grammar points"
            />
            {search && (
              <button
                type="button"
                className="grammar-search-clear"
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="grammar-filter-row secondary">
          <button
            type="button"
            className={`filter-pill subtle pressable${starredOnly ? " active" : ""}`}
            onClick={() => setStarredOnly((v) => !v)}
            aria-pressed={starredOnly}
          >
            <Star size={12} fill={starredOnly ? "currentColor" : "none"} />
            <span>
              Starred{starredIds.size > 0 ? ` (${starredIds.size})` : ""}
            </span>
          </button>

          {viewMode === "list" && summary && (
            <select
              className="grammar-cluster-select"
              value={clusterFilter}
              onChange={(e) => setClusterFilter(e.target.value)}
              aria-label="Filter by category"
            >
              <option value="ALL">All 8 Categories</option>
              {summary.clusters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.total})
                </option>
              ))}
            </select>
          )}

          <span className="grammar-result-count">
            Showing <strong>{filteredPoints.length}</strong> of {allPoints.length}
          </span>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="grammar-loading">
          <Loader2 size={22} className="spin" />
          <span>Loading HSK 2025 grammar map…</span>
        </div>
      ) : error ? (
        <div className="grammar-error-box">{error}</div>
      ) : viewMode === "mindmap" && summary ? (
        <GrammarMindmap
          clusters={summary.clusters}
          points={filteredPoints}
          activeLevel={level}
          starredIds={starredIds}
          practiceCards={practiceCards}
          onToggleStar={toggleStar}
          onTogglePractice={onTogglePractice}
          focusedClusterId={focusedClusterId}
          onFocusCluster={setFocusedClusterId}
          onSelectPoint={setSelectedPoint}
        />
      ) : (
        <div className="grammar-list">
          {filteredPoints.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state-title">No matching grammar points</p>
              <p className="empty-state-desc">
                {starredOnly
                  ? "Star any grammar point to save it here for focused practice."
                  : "Try clearing your search or switching to All Levels."}
              </p>
            </div>
          ) : (
            filteredPoints.map((pt) => {
              const isStarred = starredIds.has(pt.id);
              const practiceEntry = practiceCards[pt.id] || null;
              const inPractice = Boolean(practiceEntry);
              const badgeText = practiceEntry
                ? formatPracticeBadge(practiceEntry.fsrs)
                : "Practice";
              return (
                <div
                  key={pt.id}
                  role="button"
                  tabIndex={0}
                  className="grammar-list-row pressable"
                  onClick={() => setSelectedPoint(pt)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedPoint(pt);
                    }
                  }}
                >
                  <div className="grammar-list-left">
                    <div className="grammar-list-head">
                      <span className="hsk-level-pill small">{pt.hsk_level}</span>
                      <span
                        className="cluster-mini-pill"
                        style={{ "--cluster-color": pt.cluster_color } as React.CSSProperties}
                      >
                        <span className="cluster-dot" />
                        {pt.cluster_name}
                      </span>
                    </div>
                    <div className="grammar-list-main">
                      <span className="grammar-list-pattern">{pt.pattern}</span>
                      <span className="grammar-list-title">{pt.short_title}</span>
                    </div>
                    <p className="grammar-list-when">{pt.when_to_use}</p>
                  </div>
                  <div className="grammar-list-right">
                    <button
                      type="button"
                      className={`practice-chip-btn pressable${inPractice ? " active" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePractice(pt.id);
                      }}
                      title={inPractice ? `${badgeText} (click to remove)` : "Add to Grammar Practice"}
                    >
                      {inPractice ? <Check size={12} strokeWidth={2.5} /> : <Plus size={12} strokeWidth={2.5} />}
                      <span>{badgeText}</span>
                    </button>
                    <button
                      type="button"
                      className={`star-btn pressable${isStarred ? " starred" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStar(pt.id);
                      }}
                      aria-label={isStarred ? "Unstar" : "Star"}
                      title={isStarred ? "Unstar" : "Star for practice"}
                    >
                      <Star size={15} fill={isStarred ? "currentColor" : "none"} />
                    </button>
                    <ChevronRight size={17} className="grammar-list-chevron" />
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Centered Grammar Detail Modal Window */}
      <AnimatePresence>
        {selectedPoint && (
          <GrammarDetailSheet
            point={selectedPoint}
            starred={starredIds.has(selectedPoint.id)}
            practiceEntry={practiceCards[selectedPoint.id] || null}
            aiSettings={aiSettings}
            onUpdatePoint={handleUpdatePoint}
            onToggleStar={toggleStar}
            onTogglePractice={onTogglePractice}
            onOpenRelatedCard={(id) => {
              const found = allPoints.find((p) => p.id === id);
              if (found) setSelectedPoint(found);
            }}
            onClose={() => setSelectedPoint(null)}
          />
        )}
      </AnimatePresence>
      {/* Add Custom Grammar Modal */}
      <AnimatePresence>
        {addModalOpen && summary && (
          <AddGrammarModal
            clusters={summary.clusters}
            customPoints={loadCustomGrammarPoints()}
            aiSettings={aiSettings}
            onSave={handleAddCustomGrammar}
            onOpenExisting={(id) => {
              const found = allPoints.find((p) => p.id === id);
              if (found) setSelectedPoint(found);
            }}
            onClose={() => setAddModalOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
