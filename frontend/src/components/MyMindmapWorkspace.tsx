import {
  Check,
  Link2,
  List,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import {
  fetchGrammarPoints,
  organizeMindmapGraphApi,
  type MindmapSynthesizeResponse,
} from "../api";
import { formatPracticeBadge } from "../fsrs";
import {
  nextMindmapNodeId,
  type MyMindmapGroup,
  type MyMindmapNode,
  type MyMindmapState,
} from "../mindmapStore";
import type { PracticeCardEntry } from "../practiceStore";
import type { AiSettings, GrammarPoint } from "../types";
import { GrammarDetailSheet } from "./GrammarDetailSheet";
import { loadCustomGrammarPoints } from "./GrammarWorkspace";
import { MindmapDiscoverModal } from "./MindmapDiscoverModal";
import { MyMindmapNodeModal } from "./MyMindmapNodeModal";

interface MyMindmapWorkspaceProps {
  mindmap: MyMindmapState;
  practiceCards: Record<number, PracticeCardEntry>;
  aiSettings: AiSettings;
  onChangeMindmap: (next: MyMindmapState) => void;
  onTogglePractice: (id: number) => void;
  onPracticeNodeNow: (id: number) => void;
  onOpenSettings: () => void;
}

export function MyMindmapWorkspace({
  mindmap,
  practiceCards,
  aiSettings,
  onChangeMindmap,
  onTogglePractice,
  onPracticeNodeNow,
  onOpenSettings,
}: MyMindmapWorkspaceProps) {
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [organizing, setOrganizing] = useState(false);
  const [orgError, setOrgError] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [inspectHskCard, setInspectHskCard] = useState<GrammarPoint | null>(null);
  const [hskMap, setHskMap] = useState<Map<number, GrammarPoint>>(new Map());

  const hasAiKey = aiSettings.apiKey.trim().length > 0;

  useEffect(() => {
    let cancelled = false;
    fetchGrammarPoints()
      .then((pts) => {
        if (cancelled) return;
        const m = new Map<number, GrammarPoint>();
        for (const p of pts) m.set(p.id, p);
        for (const cp of loadCustomGrammarPoints()) m.set(cp.id, cp);
        setHskMap(m);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const groupMap = useMemo(() => {
    const m = new Map<string, MyMindmapGroup>();
    for (const g of mindmap.groups) m.set(g.id, g);
    return m;
  }, [mindmap.groups]);

  const selectedNode = useMemo(
    () => mindmap.nodes.find((n) => n.id === selectedNodeId) || null,
    [mindmap.nodes, selectedNodeId]
  );

  // Run AI graph organizer to cluster and connect personal topics
  const runOrganize = async (nodesList: MyMindmapNode[]) => {
    if (nodesList.length === 0) {
      onChangeMindmap({
        ...mindmap,
        nodes: [],
        groups: [],
        edges: [],
      });
      return;
    }
    if (!hasAiKey) return;
    setOrganizing(true);
    setOrgError("");
    try {
      const res = await organizeMindmapGraphApi(
        nodesList.map((n) => ({
          id: n.id,
          title: n.title,
          pattern: n.pattern,
          intent: n.intent,
        })),
        aiSettings
      );
      const updatedNodes = nodesList.map((n) => ({
        ...n,
        group_id: res.node_groups[String(n.id)] || res.groups[0]?.id || "general",
      }));
      onChangeMindmap({
        ...mindmap,
        nodes: updatedNodes,
        groups: res.groups,
        edges: res.edges,
      });
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : "Could not organize graph.");
    } finally {
      setOrganizing(false);
    }
  };

  const handleCreateNode = async (
    synth: MindmapSynthesizeResponse,
    alsoAddToPractice: boolean
  ) => {
    const now = new Date().toISOString();
    const newId = nextMindmapNodeId(mindmap);
    const newNode: MyMindmapNode = {
      id: newId,
      title: synth.title,
      pattern: synth.pattern,
      intent: synth.intent,
      summary: synth.summary,
      how_to_use: synth.how_to_use,
      examples: synth.examples,
      linked_grammar_ids: synth.linked_grammar_ids,
      group_id: mindmap.groups[0]?.id || "core-topics",
      createdAt: now,
      updatedAt: now,
    };

    const nextNodes = [...mindmap.nodes, newNode];
    const fallbackGroups =
      mindmap.groups.length > 0
        ? mindmap.groups
        : [
            {
              id: "core-topics",
              name: "My Topics",
              description: "Your personal Chinese map.",
              color: "#0071e3",
            },
          ];

    onChangeMindmap({
      ...mindmap,
      nodes: nextNodes,
      groups: fallbackGroups,
    });

    if (alsoAddToPractice) {
      onTogglePractice(newId);
    }

    // Automatically re-organize groups & connections across the user's Mindmap!
    await runOrganize(nextNodes);
  };

  const handleUpdateNode = (updated: MyMindmapNode) => {
    onChangeMindmap({
      ...mindmap,
      nodes: mindmap.nodes.map((n) => (n.id === updated.id ? updated : n)),
    });
  };

  const handleDeleteNode = (id: number) => {
    const remaining = mindmap.nodes.filter((n) => n.id !== id);
    const remainingEdges = mindmap.edges.filter(
      (e) => e.from_id !== id && e.to_id !== id
    );
    const usedGids = new Set(remaining.map((n) => n.group_id));
    const remainingGroups = mindmap.groups.filter((g) => usedGids.has(g.id));
    onChangeMindmap({
      ...mindmap,
      nodes: remaining,
      groups: remainingGroups,
      edges: remainingEdges,
    });
    if (selectedNodeId === id) setSelectedNodeId(null);
  };

  // Compute deterministic 2D spatial layout for the SVG + HTML Mindmap Graph
  const graphLayout = useMemo(() => {
    const groups =
      mindmap.groups.length > 0
        ? mindmap.groups
        : [
            {
              id: "core-topics",
              name: "My Topics",
              description: "",
              color: "#0071e3",
            },
          ];

    const byGroup = new Map<string, MyMindmapNode[]>();
    for (const g of groups) byGroup.set(g.id, []);
    for (const n of mindmap.nodes) {
      const targetGid = byGroup.has(n.group_id) ? n.group_id : groups[0].id;
      byGroup.get(targetGid)!.push(n);
    }
    const activeGroups = groups.filter((g) => (byGroup.get(g.id) || []).length > 0);

    // Arrange groups in a clean radial/columnar canvas (980px coordinate width)
    const canvasW = 980;
    const hubX = canvasW / 2;
    const nodeW = 248;
    const nodeH = 104;
    const nodeGapY = 18;
    const groupGapY = 34;

    const leftGroups: MyMindmapGroup[] = [];
    const rightGroups: MyMindmapGroup[] = [];
    activeGroups.forEach((g, idx) => {
      if (idx % 2 === 0) leftGroups.push(g);
      else rightGroups.push(g);
    });

    interface PlacedGroup {
      group: MyMindmapGroup;
      side: "left" | "right";
      x: number;
      y: number;
      w: number;
      h: number;
      anchorX: number;
      anchorY: number;
      nodes: Array<{ node: MyMindmapNode; x: number; y: number; cx: number; cy: number }>;
    }

    const layoutSide = (list: MyMindmapGroup[], side: "left" | "right"): PlacedGroup[] => {
      const placed: PlacedGroup[] = [];
      let cursorY = 32;
      const boxX = side === "left" ? 28 : canvasW - 28 - (nodeW + 28);
      const boxW = nodeW + 28;
      for (const g of list) {
        const gNodes = byGroup.get(g.id) || [];
        const headerH = 44;
        const innerH = gNodes.length * nodeH + Math.max(0, gNodes.length - 1) * nodeGapY;
        const boxH = headerH + innerH + 18;
        const placedNodes = gNodes.map((n, i) => {
          const nx = boxX + 14;
          const ny = cursorY + headerH + i * (nodeH + nodeGapY);
          return {
            node: n,
            x: nx,
            y: ny,
            cx: side === "left" ? nx + nodeW : nx,
            cy: ny + nodeH / 2,
          };
        });
        placed.push({
          group: g,
          side,
          x: boxX,
          y: cursorY,
          w: boxW,
          h: boxH,
          anchorX: side === "left" ? boxX + boxW : boxX,
          anchorY: cursorY + boxH / 2,
          nodes: placedNodes,
        });
        cursorY += boxH + groupGapY;
      }
      return placed;
    };

    const placedLeft = layoutSide(leftGroups, "left");
    const placedRight = layoutSide(rightGroups, "right");
    const allPlaced = [...placedLeft, ...placedRight];

    const maxBottom = allPlaced.reduce((m, g) => Math.max(m, g.y + g.h), 380);
    const canvasH = Math.max(460, maxBottom + 36);
    const hubY = canvasH / 2;

    const nodeCoords = new Map<
      number,
      { cx: number; cy: number; side: "left" | "right"; color: string }
    >();
    for (const pg of allPlaced) {
      for (const pn of pg.nodes) {
        nodeCoords.set(pn.node.id, {
          cx: pn.cx,
          cy: pn.cy,
          side: pg.side,
          color: pg.group.color,
        });
      }
    }

    return { canvasW, canvasH, hubX, hubY, placedGroups: allPlaced, nodeCoords };
  }, [mindmap.groups, mindmap.nodes]);

  const connectedToHovered = useMemo(() => {
    const set = new Set<number>();
    if (hoveredNodeId === null) return set;
    set.add(hoveredNodeId);
    for (const e of mindmap.edges) {
      if (e.from_id === hoveredNodeId) set.add(e.to_id);
      if (e.to_id === hoveredNodeId) set.add(e.from_id);
    }
    return set;
  }, [hoveredNodeId, mindmap.edges]);

  return (
    <div className="grammar-workspace">
      <div className="grammar-hero">
        <div>
          <h1 className="hero-title">My Mindmap</h1>
          <p className="hero-subtitle">
            Build your own higher-level Chinese grammar map from what you want to express —
            linked back to HSK reference cards and connected by AI.
          </p>
        </div>

        <div className="grammar-hero-actions">
          <button
            type="button"
            className="add-grammar-btn pressable"
            onClick={() => setDiscoverOpen(true)}
          >
            <Plus size={15} strokeWidth={2.5} />
            <span>What do you want to learn?</span>
          </button>

          {mindmap.nodes.length >= 2 && hasAiKey && (
            <button
              type="button"
              className="practice-tool-btn pressable"
              onClick={() => void runOrganize(mindmap.nodes)}
              disabled={organizing}
              title="Re-cluster groups and discover semantic links across your Mindmap"
            >
              <RefreshCw size={13} className={organizing ? "spin" : ""} />
              <span>{organizing ? "Organizing…" : "Re-organize"}</span>
            </button>
          )}

          {mindmap.nodes.length > 0 && (
            <div className="mode-segmented grammar-view-toggle" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "graph"}
                className={`mode-tab${viewMode === "graph" ? " active" : ""}`}
                onClick={() => setViewMode("graph")}
              >
                {viewMode === "graph" && (
                  <motion.span
                    layoutId="mymap-view-pill"
                    className="mode-pill-bg"
                    transition={{ type: "spring", bounce: 0, duration: 0.3 }}
                  />
                )}
                <Network size={14} />
                <span>Graph</span>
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
                    layoutId="mymap-view-pill"
                    className="mode-pill-bg"
                    transition={{ type: "spring", bounce: 0, duration: 0.3 }}
                  />
                )}
                <List size={14} />
                <span>List</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {orgError && <div className="grammar-error-box">{orgError}</div>}

      {/* Empty Canvas State — Starts from Zero! */}
      {mindmap.nodes.length === 0 ? (
        <div className="mymap-empty-canvas">
          <div className="mymap-empty-inner">
            <span className="mymap-empty-orb">
              <Sparkles size={26} strokeWidth={1.8} />
            </span>
            <h2>Your personal Chinese map starts empty</h2>
            <p>
              Tell us what kind of sentences you want to express (like conditionals,
              softening refusals, or expressing regrets). AI searches all 593 HSK cards,
              links what fits, synthesizes a crisp summary, and connects your growing graph.
            </p>
            <button
              type="button"
              className="practice-hero-btn pressable"
              style={{ maxWidth: 320 }}
              onClick={() => setDiscoverOpen(true)}
            >
              <Plus size={18} strokeWidth={2.5} />
              <span>What do you want to learn?</span>
            </button>
          </div>
        </div>
      ) : viewMode === "graph" ? (
        /* Interactive 2D Visual Mindmap Canvas */
        <div className="mymap-canvas-shell">
          <div
            className="mymap-canvas-stage"
            style={{
              width: graphLayout.canvasW,
              height: graphLayout.canvasH,
            }}
          >
            {/* SVG Layer: Hub -> Group curves + Cross-Topic Semantic Edges */}
            <svg
              className="mymap-svg-layer"
              width={graphLayout.canvasW}
              height={graphLayout.canvasH}
              viewBox={`0 0 ${graphLayout.canvasW} ${graphLayout.canvasH}`}
            >
              {/* Hub to Group connectors */}
              {graphLayout.placedGroups.map((pg) => {
                const dx = pg.side === "left" ? -90 : 90;
                const d = `M ${graphLayout.hubX} ${graphLayout.hubY} C ${
                  graphLayout.hubX + dx
                } ${graphLayout.hubY}, ${pg.anchorX - dx * 0.6} ${pg.anchorY}, ${
                  pg.anchorX
                } ${pg.anchorY}`;
                return (
                  <path
                    key={`hub-${pg.group.id}`}
                    d={d}
                    fill="none"
                    stroke={pg.group.color}
                    strokeWidth="2"
                    strokeOpacity={hoveredNodeId ? 0.16 : 0.34}
                  />
                );
              })}

              {/* Cross-Topic AI Semantic Edges */}
              {mindmap.edges.map((edge, idx) => {
                const from = graphLayout.nodeCoords.get(edge.from_id);
                const to = graphLayout.nodeCoords.get(edge.to_id);
                if (!from || !to) return null;
                const isActive =
                  hoveredNodeId === edge.from_id || hoveredNodeId === edge.to_id;
                const midX = (from.cx + to.cx) / 2;
                const midY = (from.cy + to.cy) / 2;
                // Curve gently through the central channel so edges stay legible
                const ctrlX =
                  from.side === to.side
                    ? from.side === "left"
                      ? from.cx + 75
                      : from.cx - 75
                    : graphLayout.hubX;
                const ctrlY = midY + (idx % 2 === 0 ? -24 : 24);
                const d = `M ${from.cx} ${from.cy} Q ${ctrlX} ${ctrlY}, ${to.cx} ${to.cy}`;
                const labelX = 0.25 * from.cx + 0.5 * ctrlX + 0.25 * to.cx;
                const labelY = 0.25 * from.cy + 0.5 * ctrlY + 0.25 * to.cy;

                return (
                  <g key={`edge-${edge.from_id}-${edge.to_id}`}>
                    <path
                      d={d}
                      fill="none"
                      stroke={isActive ? "var(--accent)" : "var(--ink-tertiary)"}
                      strokeWidth={isActive ? 2.4 : 1.4}
                      strokeDasharray={isActive ? undefined : "5 4"}
                      strokeOpacity={
                        hoveredNodeId === null ? 0.5 : isActive ? 0.95 : 0.14
                      }
                    />
                    {(isActive || hoveredNodeId === null) && edge.label && (
                      <g
                        transform={`translate(${labelX}, ${labelY})`}
                        opacity={isActive ? 1 : 0.78}
                      >
                        <rect
                          x={-Math.min(72, edge.label.length * 3.6 + 10)}
                          y={-10}
                          width={Math.min(144, edge.label.length * 7.2 + 20)}
                          height={20}
                          rx={10}
                          fill="var(--bg-surface)"
                          stroke={isActive ? "var(--accent)" : "var(--hairline-strong)"}
                          strokeWidth="1"
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="10.5"
                          fontWeight="600"
                          fill={isActive ? "var(--accent)" : "var(--ink-secondary)"}
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* Center Personal Hub */}
            <div
              className="mymap-center-hub"
              style={{
                left: graphLayout.hubX - 66,
                top: graphLayout.hubY - 66,
              }}
            >
              <span className="mindmap-hub-kicker">Personal</span>
              <strong className="mindmap-hub-title">My Chinese</strong>
              <span className="mindmap-hub-count">
                {mindmap.nodes.length}{" "}
                {mindmap.nodes.length === 1 ? "topic" : "topics"}
              </span>
              {organizing && <Loader2 size={13} className="spin" style={{ marginTop: 3 }} />}
            </div>

            {/* Thematic Group Containers & Interactive Topic Nodes */}
            {graphLayout.placedGroups.map((pg) => (
              <div
                key={pg.group.id}
                className="mymap-group-box"
                style={
                  {
                    left: pg.x,
                    top: pg.y,
                    width: pg.w,
                    height: pg.h,
                    "--cluster-color": pg.group.color,
                  } as React.CSSProperties
                }
              >
                <div className="mymap-group-head">
                  <span className="cluster-dot" />
                  <span className="mymap-group-name">{pg.group.name}</span>
                </div>

                {pg.nodes.map(({ node, x, y }) => {
                  const pEntry = practiceCards[node.id] || null;
                  const dimmed =
                    hoveredNodeId !== null && !connectedToHovered.has(node.id);
                  return (
                    <button
                      key={node.id}
                      type="button"
                      className={`mymap-node-card pressable${dimmed ? " dimmed" : ""}${
                        hoveredNodeId === node.id ? " hovered" : ""
                      }`}
                      style={{
                        left: x - pg.x,
                        top: y - pg.y,
                      }}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                      onClick={() => setSelectedNodeId(node.id)}
                    >
                      <div className="mymap-node-top">
                        <span className="mymap-node-title">{node.title}</span>
                      </div>
                      {node.pattern && (
                        <div className="mymap-node-pattern">{node.pattern}</div>
                      )}
                      <div className="mymap-node-footer">
                        <span className="mymap-node-links">
                          <Link2 size={11} />
                          {node.linked_grammar_ids.length} HSK
                        </span>
                        {pEntry && (
                          <span className="practice-chip-btn active">
                            <Check size={10} strokeWidth={2.8} />
                            <span>{formatPracticeBadge(pEntry.fsrs)}</span>
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Clean List View Fallback */
        <div className="grammar-list">
          {mindmap.nodes.map((node) => {
            const grp = groupMap.get(node.group_id);
            const pEntry = practiceCards[node.id] || null;
            return (
              <button
                key={node.id}
                type="button"
                className="grammar-list-row pressable"
                onClick={() => setSelectedNodeId(node.id)}
              >
                <div className="grammar-list-left">
                  <div className="grammar-list-head">
                    <span
                      className="cluster-mini-pill"
                      style={{ "--cluster-color": grp?.color || "#0071e3" } as React.CSSProperties}
                    >
                      <span className="cluster-dot" />
                      {grp?.name || "My Mindmap"}
                    </span>
                    <span className="mymap-node-links">
                      <Link2 size={11} />
                      {node.linked_grammar_ids.length} linked HSK
                    </span>
                    {pEntry && (
                      <span className="practice-chip-btn active">
                        <Check size={10} strokeWidth={2.8} />
                        <span>{formatPracticeBadge(pEntry.fsrs)}</span>
                      </span>
                    )}
                  </div>
                  <div className="grammar-list-main">
                    <span className="grammar-list-pattern">{node.title}</span>
                    {node.pattern && (
                      <span className="grammar-list-title">{node.pattern}</span>
                    )}
                  </div>
                  {node.intent && <p className="grammar-list-when">{node.intent}</p>}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Interactive Discovery Modal */}
      <AnimatePresence>
        {discoverOpen && (
          <MindmapDiscoverModal
            existingNodes={mindmap.nodes}
            customPoints={loadCustomGrammarPoints()}
            aiSettings={aiSettings}
            onInspectHskCard={(id) => {
              const found = hskMap.get(id);
              if (found) setInspectHskCard(found);
            }}
            onCreateNode={handleCreateNode}
            onOpenSettings={onOpenSettings}
            onClose={() => setDiscoverOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* Personal Topic Detail Modal */}
      <AnimatePresence>
        {selectedNode && (
          <MyMindmapNodeModal
            node={selectedNode}
            group={groupMap.get(selectedNode.group_id)}
            linkedCards={selectedNode.linked_grammar_ids
              .map((id) => hskMap.get(id))
              .filter((x): x is GrammarPoint => Boolean(x))}
            practiceEntry={practiceCards[selectedNode.id] || null}
            aiSettings={aiSettings}
            onUpdateNode={handleUpdateNode}
            onDeleteNode={handleDeleteNode}
            onTogglePractice={onTogglePractice}
            onPracticeNow={onPracticeNodeNow}
            onInspectLinkedCard={(card) => setInspectHskCard(card)}
            onClose={() => setSelectedNodeId(null)}
          />
        )}
      </AnimatePresence>

      {/* Underlying HSK Reference Card Modal (opened on top when clicking a linked HSK card) */}
      <AnimatePresence>
        {inspectHskCard && (
          <GrammarDetailSheet
            point={inspectHskCard}
            starred={false}
            practiceEntry={practiceCards[inspectHskCard.id] || null}
            aiSettings={aiSettings}
            onUpdatePoint={(u) => {
              setHskMap((prev) => new Map(prev).set(u.id, u));
              setInspectHskCard(u);
            }}
            onToggleStar={() => {}}
            onTogglePractice={onTogglePractice}
            onClose={() => setInspectHskCard(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
