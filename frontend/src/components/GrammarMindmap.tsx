import { ArrowLeft, Check, ChevronRight, Plus, Star } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo } from "react";
import { formatPracticeBadge } from "../fsrs";
import type { PracticeCardEntry } from "../practiceStore";
import type { GrammarClusterSummary, GrammarPoint } from "../types";

interface GrammarMindmapProps {
  clusters: GrammarClusterSummary[];
  points: GrammarPoint[];
  activeLevel: string;
  starredIds: Set<number>;
  practiceCards: Record<number, PracticeCardEntry>;
  onToggleStar: (id: number) => void;
  onTogglePractice: (id: number) => void;
  focusedClusterId: string | null;
  onFocusCluster: (clusterId: string | null) => void;
  onSelectPoint: (point: GrammarPoint) => void;
}

export function GrammarMindmap({
  clusters,
  points,
  activeLevel,
  starredIds,
  practiceCards,
  onToggleStar,
  onTogglePractice,
  focusedClusterId,
  onFocusCluster,
  onSelectPoint,
}: GrammarMindmapProps) {
  const pointsByCluster = useMemo(() => {
    const map = new Map<string, GrammarPoint[]>();
    for (const p of points) {
      const arr = map.get(p.cluster_id) || [];
      arr.push(p);
      map.set(p.cluster_id, arr);
    }
    return map;
  }, [points]);

  const leftClusters = clusters.slice(0, 4);
  const rightClusters = clusters.slice(4, 8);

  const focusedCluster = useMemo(
    () => clusters.find((c) => c.id === focusedClusterId) || null,
    [clusters, focusedClusterId]
  );

  const subcategoryGroups = useMemo(() => {
    if (!focusedClusterId) return [];
    const list = pointsByCluster.get(focusedClusterId) || [];
    const grouped = new Map<string, GrammarPoint[]>();
    for (const pt of list) {
      const key = pt.subcategory || "General";
      const arr = grouped.get(key) || [];
      arr.push(pt);
      grouped.set(key, arr);
    }
    return Array.from(grouped.entries()).sort(
      (a, b) => a[1][0].hsk_order - b[1][0].hsk_order
    );
  }, [focusedClusterId, pointsByCluster]);

  const branchYs = [14, 38, 62, 86];

  const renderClusterNode = (c: GrammarClusterSummary) => {
    const list = pointsByCluster.get(c.id) || [];
    return (
      <button
        key={c.id}
        type="button"
        className={`mindmap-cluster-node pressable${list.length === 0 ? " muted" : ""}`}
        style={{ "--cluster-color": c.color } as React.CSSProperties}
        onClick={() => list.length > 0 && onFocusCluster(c.id)}
        disabled={list.length === 0}
      >
        <div className="mindmap-node-top">
          <span className="cluster-dot" />
          <span className="mindmap-node-title">{c.name}</span>
          <ChevronRight size={15} className="mindmap-node-chevron" />
        </div>
        <p className="mindmap-node-desc">{c.description}</p>
        <div className="mindmap-node-meta">
          <span className="mindmap-count-pill">{list.length} points</span>
        </div>
      </button>
    );
  };

  return (
    <div className="mindmap-shell">
      <AnimatePresence mode="wait">
        {!focusedCluster ? (
          <motion.div
            key="overview"
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.985 }}
            transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            className="mindmap-overview"
          >
            <div className="mindmap-col mindmap-col-left">
              {leftClusters.map(renderClusterNode)}
            </div>

            <div className="mindmap-center-stage">
              <svg
                className="mindmap-svg-lines"
                viewBox="0 0 220 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {leftClusters.map((c, idx) => (
                  <path
                    key={`l-${c.id}`}
                    d={`M 110 50 C 60 50, 52 ${branchYs[idx]}, 2 ${branchYs[idx]}`}
                    fill="none"
                    stroke={c.color}
                    strokeWidth="1.35"
                    strokeOpacity="0.42"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {rightClusters.map((c, idx) => (
                  <path
                    key={`r-${c.id}`}
                    d={`M 110 50 C 160 50, 168 ${branchYs[idx]}, 218 ${branchYs[idx]}`}
                    fill="none"
                    stroke={c.color}
                    strokeWidth="1.35"
                    strokeOpacity="0.42"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>

              <div className="mindmap-hub">
                <span className="mindmap-hub-kicker">
                  {activeLevel === "ALL" ? "HSK 1 – 9" : activeLevel}
                </span>
                <strong className="mindmap-hub-title">Grammar Map</strong>
                <span className="mindmap-hub-count">
                  {points.length} {points.length === 1 ? "point" : "points"}
                </span>
                <span className="mindmap-hub-hint">Select a branch</span>
              </div>
            </div>

            <div className="mindmap-col mindmap-col-right">
              {rightClusters.map(renderClusterNode)}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key={`branch-${focusedCluster.id}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ type: "spring", bounce: 0, duration: 0.28 }}
            className="mindmap-branch-view"
            style={{ "--cluster-color": focusedCluster.color } as Record<string, string>}
          >
            <div className="branch-header">
              <button
                type="button"
                className="branch-back-btn pressable"
                onClick={() => onFocusCluster(null)}
              >
                <ArrowLeft size={15} />
                <span>All 8 Branches</span>
              </button>
              <div className="branch-title-group">
                <span className="cluster-dot large" />
                <div>
                  <h2 className="branch-title">{focusedCluster.name}</h2>
                  <p className="branch-subtitle">{focusedCluster.description}</p>
                </div>
              </div>
            </div>

            <div className="branch-tree">
              {subcategoryGroups.map(([subcat, items]) => (
                <div key={subcat} className="branch-subcat-group">
                  <div className="branch-subcat-rail">
                    <span className="branch-subcat-pill">
                      {subcat}
                      <span className="branch-subcat-count">{items.length}</span>
                    </span>
                  </div>
                  <div className="branch-leaves">
                    {items.map((pt) => {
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
                          className="mindmap-leaf pressable"
                          onClick={() => onSelectPoint(pt)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectPoint(pt);
                            }
                          }}
                        >
                          <div className="leaf-top">
                            <span className="hsk-level-pill small">{pt.hsk_level}</span>
                            <div className="leaf-top-actions">
                              <button
                                type="button"
                                className={`practice-chip-btn pressable${inPractice ? " active" : ""}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTogglePractice(pt.id);
                                }}
                                title={inPractice ? `${badgeText} (click to remove)` : "Add to Practice Mode"}
                                aria-label={inPractice ? "Remove from Practice Mode" : "Add to Practice Mode"}
                              >
                                {inPractice ? <Check size={11} strokeWidth={2.6} /> : <Plus size={11} strokeWidth={2.6} />}
                                <span>{badgeText}</span>
                              </button>
                              <button
                                type="button"
                                className={`star-btn compact pressable${isStarred ? " starred" : ""}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleStar(pt.id);
                                }}
                                aria-label={isStarred ? "Unstar" : "Star"}
                              >
                                <Star size={13} fill={isStarred ? "currentColor" : "none"} />
                              </button>
                            </div>
                          </div>
                          <div className="leaf-pattern">{pt.pattern}</div>
                          <div className="leaf-title">{pt.short_title}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
