/**
 * Personal "My Mindmap" persistence store.
 * Starts from zero and grows as the user discovers and synthesizes higher-level
 * grammar topics linked to underlying HSK 2025 reference cards.
 * Node IDs start at 20001 so they integrate seamlessly with Practice Mode (FSRS).
 */

import type { GrammarExample, GrammarPoint } from "./types";

const STORAGE_KEY = "kuai-vocab:my-mindmap-v1";

export interface MyMindmapGroup {
  id: string;
  name: string;
  description: string;
  color: string;
}

export interface MyMindmapEdge {
  from_id: number;
  to_id: number;
  label: string;
}

export interface MyMindmapNode {
  id: number; // 20001+
  title: string;
  pattern: string;
  intent: string;
  summary: string;
  how_to_use: string;
  examples: GrammarExample[];
  linked_grammar_ids: number[];
  group_id: string;
  createdAt: string;
  updatedAt: string;
}

export interface MyMindmapState {
  version: 1;
  updatedAt: string;
  nodes: MyMindmapNode[];
  groups: MyMindmapGroup[];
  edges: MyMindmapEdge[];
}

function emptyMindmap(): MyMindmapState {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    nodes: [],
    groups: [],
    edges: [],
  };
}

export function loadMyMindmap(): MyMindmapState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyMindmap();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.nodes)) {
      return emptyMindmap();
    }
    return {
      version: 1,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      nodes: parsed.nodes,
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      edges: Array.isArray(parsed.edges) ? parsed.edges : [],
    };
  } catch {
    return emptyMindmap();
  }
}

export function saveMyMindmap(state: MyMindmapState): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...state,
        version: 1,
        updatedAt: new Date().toISOString(),
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function nextMindmapNodeId(state: MyMindmapState): number {
  const maxId = state.nodes.reduce((m, n) => Math.max(m, n.id), 20000);
  return maxId + 1;
}

/**
 * Convert a personal MyMindmapNode into a GrammarPoint-compatible shape so it
 * works seamlessly inside Practice Mode (FSRS-5 + Express Yourself + AI Evaluator).
 */
export function mindmapNodeToGrammarPoint(
  node: MyMindmapNode,
  groups: MyMindmapGroup[] = []
): GrammarPoint {
  const grp = groups.find((g) => g.id === node.group_id);
  return {
    id: node.id,
    hsk_level: "My Map",
    hsk_order: 9,
    pattern: node.pattern || node.title,
    short_title: node.title,
    cluster_id: grp?.id || "my-map",
    cluster_name: grp?.name || "My Mindmap",
    cluster_color: grp?.color || "#0071e3",
    subcategory: node.intent || "Personal Topic",
    importance: 3,
    when_to_use: node.summary,
    how_to_use: node.how_to_use,
    examples: node.examples || [],
  };
}
