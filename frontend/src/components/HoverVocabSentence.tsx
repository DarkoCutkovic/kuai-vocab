import { useMemo, useState } from "react";
import type { PracticeVocabHint } from "../api";

interface HoverVocabSentenceProps {
  text: string;
  hints: PracticeVocabHint[];
}

interface Segment {
  text: string;
  hint?: PracticeVocabHint;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function HoverVocabSentence({ text, hints }: HoverVocabSentenceProps) {
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);

  const segments = useMemo<Segment[]>(() => {
    if (!text || !hints || hints.length === 0) {
      return [{ text }];
    }
    // Sort longer phrases first so multi-word hints match before single words
    const sorted = [...hints]
      .filter((h) => h.word && h.zh)
      .sort((a, b) => b.word.length - a.word.length);

    if (sorted.length === 0) return [{ text }];

    const byLower = new Map<string, PracticeVocabHint>();
    for (const h of sorted) {
      const k = h.word.toLowerCase();
      if (!byLower.has(k)) byLower.set(k, h);
    }

    const pattern = sorted.map((h) => `\\b${escapeRegExp(h.word)}\\b`).join("|");
    let re: RegExp;
    try {
      re = new RegExp(`(${pattern})`, "gi");
    } catch {
      return [{ text }];
    }

    const parts = text.split(re);
    const out: Segment[] = [];
    for (const part of parts) {
      if (!part) continue;
      const hint = byLower.get(part.toLowerCase());
      out.push(hint ? { text: part, hint } : { text: part });
    }
    return out;
  }, [text, hints]);

  return (
    <span className="hover-sentence">
      {segments.map((seg, idx) => {
        if (!seg.hint) {
          return <span key={idx}>{seg.text}</span>;
        }
        const isPinned = pinnedIdx === idx;
        return (
          <span
            key={idx}
            className={`vocab-hint-word${isPinned ? " pinned" : ""}`}
            tabIndex={0}
            onClick={() => setPinnedIdx((prev) => (prev === idx ? null : idx))}
            onBlur={() => setPinnedIdx((prev) => (prev === idx ? null : prev))}
          >
            {seg.text}
            <span className="vocab-hint-tooltip" role="tooltip">
              <span className="vocab-hint-zh">{seg.hint.zh}</span>
              <span className="vocab-hint-py">{seg.hint.pinyin}</span>
              <span className="vocab-hint-en">{seg.hint.meaning}</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}
