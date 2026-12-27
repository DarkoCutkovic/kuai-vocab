import { AlertCircle, Image as ImageIcon, RotateCcw, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { mediaUrl } from "../api";
import type { VocabCard } from "../types";
import { AudioPill } from "./AudioPill";

interface CardRowProps {
  card: VocabCard;
  onInspect: (card: VocabCard) => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}

function renderBoldHtml(text: string) {
  // Safely render only <b>...</b> bold tags from SentenceSimplified
  const parts = text.split(/(<b>.*?<\/b>)/g);
  return parts.map((part, idx) => {
    const m = part.match(/^<b>(.*)<\/b>$/);
    if (m) return <b key={idx}>{m[1]}</b>;
    return <span key={idx}>{part}</span>;
  });
}

export function CardRow({ card, onInspect, onRemove, onRetry }: CardRowProps) {
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.18 } }}
      transition={{ type: "spring", bounce: 0, duration: 0.36 }}
      className="vocab-row"
      onClick={() => {
        if (card.status === "ready") onInspect(card);
      }}
      style={{ cursor: card.status === "ready" ? "pointer" : "default" }}
    >
      {/* Thumbnail */}
      <div className="vocab-thumb-wrap">
        {card.status === "ready" && card.imageFile ? (
          <img
            src={mediaUrl(card.imageFile)}
            alt={card.Meaning || card.Simplified}
            className="vocab-thumb"
            loading="lazy"
          />
        ) : card.status === "loading" ? (
          <div
            className="skeleton-line"
            style={{ width: "100%", height: "100%", borderRadius: 0 }}
          />
        ) : (
          <ImageIcon size={22} strokeWidth={1.6} />
        )}
      </div>

      {/* Main Content */}
      <div className="vocab-main">
        {card.status === "loading" ? (
          <>
            <div className="vocab-head">
              <span className="vocab-hanzi">{card.inputWord}</span>
              <span className="vocab-pos">Autofilling…</span>
              {card.origin && (
                <span className="vocab-origin-badge" title={`Added from ${card.origin}`}>
                  {card.origin}
                </span>
              )}
            </div>
            <div className="skeleton-line" style={{ width: "58%", marginTop: 4 }} />
            <div className="skeleton-line" style={{ width: "82%", marginTop: 4 }} />
          </>
        ) : card.status === "error" ? (
          <>
            <div className="vocab-head">
              <span className="vocab-hanzi">{card.inputWord}</span>
              <span
                className="vocab-pos"
                style={{
                  background: "var(--danger-soft)",
                  color: "var(--danger)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <AlertCircle size={12} />
                Failed
              </span>
            </div>
            <div className="vocab-meaning" style={{ color: "var(--danger)" }}>
              {card.error || "Could not autofill this word."}
            </div>
          </>
        ) : (
          <>
            <div className="vocab-head">
              <span className="vocab-hanzi">{card.Simplified}</span>
              <span className="vocab-pinyin">{card["Pinyin.1"]}</span>
              {card["Part of speech"] && (
                <span className="vocab-pos">{card["Part of speech"]}</span>
              )}
              {card.aiFixedReason && (
                <span className="vocab-ai-badge" title={card.aiFixedReason}>
                  <Sparkles size={11} />
                  AI fixed
                </span>
              )}
              {card.origin && (
                <span className="vocab-origin-badge" title={`Added from ${card.origin}`}>
                  {card.origin}
                </span>
              )}
            </div>
            <div className="vocab-meaning" title={card.Meaning}>
              {card.Meaning}
            </div>
            {card.SentenceSimplified && (
              <div className="vocab-sentence">
                <span className="vocab-sentence-zh">
                  {renderBoldHtml(card.SentenceSimplified)}
                </span>
                <span>{card.SentenceMeaning}</span>
              </div>
            )}
            <div className="vocab-pills">
              <AudioPill filename={card.audioFile} label="Word" />
              <AudioPill filename={card.sentenceAudioFile} label="Sentence" />
            </div>
          </>
        )}
      </div>

      {/* Actions */}
      <div
        className="vocab-actions"
        onClick={(e) => e.stopPropagation()}
      >
        {card.status === "error" && (
          <button
            type="button"
            className="icon-btn pressable"
            onClick={() => onRetry(card.id)}
            title="Retry autofill"
            aria-label={`Retry ${card.inputWord}`}
          >
            <RotateCcw size={16} />
          </button>
        )}
        {card.status === "ready" && (
          <button
            type="button"
            className="icon-btn pressable"
            onClick={() => onInspect(card)}
            title="Inspect & edit card"
            aria-label={`Edit ${card.Simplified}`}
          >
            <SlidersHorizontal size={16} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn danger pressable"
          onClick={() => onRemove(card.id)}
          title="Remove card"
          aria-label={`Remove ${card.Simplified || card.inputWord}`}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </motion.article>
  );
}
