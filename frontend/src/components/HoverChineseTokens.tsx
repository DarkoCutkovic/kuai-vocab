import { useState } from "react";
import { createPortal } from "react-dom";
import type { ChineseGlossToken } from "../api";

interface HoverChineseTokensProps {
  tokens: ChineseGlossToken[];
  fallbackText?: string;
}

interface ActiveTooltip {
  idx: number;
  pinyin: string;
  meaning: string;
  left: number;
  top: number;
  placement: "top" | "bottom";
  pinned: boolean;
}

/**
 * Renders segmented Chinese text where every Chinese word reveals its
 * pinyin and English meaning in a portal-mounted floating glass popover
 * that never gets clipped by scroll containers or sticky headers.
 */
export function HoverChineseTokens({
  tokens,
  fallbackText = "",
}: HoverChineseTokensProps) {
  const [tip, setTip] = useState<ActiveTooltip | null>(null);

  if (!tokens || tokens.length === 0) {
    return <span className="zh-hover-line">{fallbackText}</span>;
  }

  const openTip = (
    el: HTMLElement,
    idx: number,
    tok: ChineseGlossToken,
    pinned: boolean
  ) => {
    const rect = el.getBoundingClientRect();
    const halfWidth = 120; // clamp nicely within viewport edges
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      halfWidth + 12,
      Math.min(window.innerWidth - halfWidth - 12, centerX)
    );
    const placeBelow = rect.top < 110;
    setTip({
      idx,
      pinyin: tok.pinyin,
      meaning: tok.meaning,
      left: clampedLeft,
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placement: placeBelow ? "bottom" : "top",
      pinned,
    });
  };

  return (
    <span className="zh-hover-line">
      {tokens.map((tok, idx) => {
        if (!tok.is_zh || (!tok.pinyin && !tok.meaning)) {
          return <span key={idx}>{tok.text}</span>;
        }
        const isActive = tip?.idx === idx;
        return (
          <span
            key={idx}
            className={`zh-gloss-word${isActive ? " pinned" : ""}`}
            tabIndex={0}
            onMouseEnter={(e) => {
              if (!tip?.pinned || tip.idx === idx) {
                openTip(e.currentTarget, idx, tok, Boolean(tip?.pinned && tip.idx === idx));
              }
            }}
            onMouseLeave={() => {
              setTip((prev) => (prev && prev.idx === idx && !prev.pinned ? null : prev));
            }}
            onFocus={(e) => openTip(e.currentTarget, idx, tok, false)}
            onBlur={() => {
              setTip((prev) => (prev && prev.idx === idx ? null : prev));
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (tip?.idx === idx && tip.pinned) {
                setTip(null);
              } else {
                openTip(e.currentTarget, idx, tok, true);
              }
            }}
          >
            {tok.text}
          </span>
        );
      })}

      {tip &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            className={`zh-gloss-portal ${tip.placement === "bottom" ? "place-bottom" : "place-top"}`}
            role="tooltip"
            style={{ left: tip.left, top: tip.top }}
          >
            {tip.pinyin && <span className="zh-gloss-py">{tip.pinyin}</span>}
            {tip.meaning && <span className="zh-gloss-en">{tip.meaning}</span>}
          </span>,
          document.body
        )}
    </span>
  );
}
