import { Check, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChineseGlossToken } from "../api";

interface HoverChineseTokensProps {
  tokens: ChineseGlossToken[];
  fallbackText?: string;
  sentenceZh?: string;
  queuedWords?: Set<string>;
  onCreateCard?: (word: string, sentenceZh: string) => void;
}

interface ActiveTooltip {
  idx: number;
  word: string;
  pinyin: string;
  meaning: string;
  left: number;
  top: number;
  placement: "top" | "bottom";
  pinned: boolean;
}

/**
 * Renders segmented Chinese text where every Chinese word reveals its
 * pinyin, English meaning, and an optional "Create Card" button inside
 * a portal-mounted floating glass popover.
 */
export function HoverChineseTokens({
  tokens,
  fallbackText = "",
  sentenceZh,
  queuedWords,
  onCreateCard,
}: HoverChineseTokensProps) {
  const [tip, setTip] = useState<ActiveTooltip | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = (idx: number) => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setTip((prev) => (prev && prev.idx === idx && !prev.pinned ? null : prev));
      closeTimerRef.current = null;
    }, 170);
  };

  useEffect(() => {
    return () => cancelClose();
  }, []);

  if (!tokens || tokens.length === 0) {
    return <span className="zh-hover-line">{fallbackText}</span>;
  }

  const openTip = (
    el: HTMLElement,
    idx: number,
    tok: ChineseGlossToken,
    pinned: boolean
  ) => {
    cancelClose();
    const rect = el.getBoundingClientRect();
    const halfWidth = 128; // clamp nicely within viewport edges
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      halfWidth + 12,
      Math.min(window.innerWidth - halfWidth - 12, centerX)
    );
    const placeBelow = rect.top < 140;
    setTip({
      idx,
      word: tok.text,
      pinyin: tok.pinyin,
      meaning: tok.meaning,
      left: clampedLeft,
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placement: placeBelow ? "bottom" : "top",
      pinned,
    });
  };

  const isQueued = Boolean(tip && queuedWords?.has(tip.word));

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
                openTip(
                  e.currentTarget,
                  idx,
                  tok,
                  Boolean(tip?.pinned && tip.idx === idx)
                );
              }
            }}
            onMouseLeave={() => {
              scheduleClose(idx);
            }}
            onFocus={(e) => openTip(e.currentTarget, idx, tok, false)}
            onBlur={() => {
              scheduleClose(idx);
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
            className={`zh-gloss-portal ${
              tip.placement === "bottom" ? "place-bottom" : "place-top"
            }`}
            role="tooltip"
            style={{ left: tip.left, top: tip.top }}
            onMouseEnter={cancelClose}
            onMouseLeave={() => {
              if (!tip.pinned) {
                scheduleClose(tip.idx);
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {tip.pinyin && <span className="zh-gloss-py">{tip.pinyin}</span>}
            {tip.meaning && <span className="zh-gloss-en">{tip.meaning}</span>}
            {onCreateCard && (
              <button
                type="button"
                className={`zh-gloss-create-btn pressable${
                  isQueued ? " is-queued" : ""
                }`}
                disabled={isQueued}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isQueued) {
                    onCreateCard(tip.word, sentenceZh || fallbackText);
                  }
                }}
              >
                {isQueued ? (
                  <>
                    <Check size={12} strokeWidth={2.5} />
                    <span>Queued for Anki</span>
                  </>
                ) : (
                  <>
                    <Plus size={12} strokeWidth={2.5} />
                    <span>Create Card</span>
                  </>
                )}
              </button>
            )}
          </span>,
          document.body
        )}
    </span>
  );
}
