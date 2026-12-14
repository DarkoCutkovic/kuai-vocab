import {
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { animate, motion, useMotionValue } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  aiAdjustCard,
  mediaUrl,
  recomputeSentence,
  regenerateAudio,
  searchImages,
  uploadImage,
} from "../api";
import type { AiSettings, CardDirection, VocabCard } from "../types";
import { AudioPill } from "./AudioPill";

interface CardInspectorSheetProps {
  card: VocabCard;
  direction: CardDirection;
  aiSettings: AiSettings;
  onUpdate: (updated: VocabCard) => void;
  onClose: () => void;
}

// Apple WWDC Designing Fluid Interfaces: exponential deceleration projection (§6)
function projectMomentum(velocityPxPerSec: number, decelerationRate = 0.998) {
  return ((velocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

// Apple rubber-band resistance at soft boundary (§9)
function rubberband(overshoot: number, dimension: number, constant = 0.55) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

function renderBoldHtml(text: string) {
  const parts = text.split(/(<b>.*?<\/b>)/g);
  return parts.map((part, idx) => {
    const m = part.match(/^<b>(.*)<\/b>$/);
    if (m) return <b key={idx}>{m[1]}</b>;
    return <span key={idx}>{part}</span>;
  });
}

export function CardInspectorSheet({
  card,
  direction,
  aiSettings,
  onUpdate,
  onClose,
}: CardInspectorSheetProps) {
  const [showBack, setShowBack] = useState(true);
  const [previewSide, setPreviewSide] = useState<"en-to-zh" | "zh-to-en">(
    direction === "zh-to-en" ? "zh-to-en" : "en-to-zh"
  );
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const hasAiKey = aiSettings.apiKey.trim().length > 0;
  const [showAllFields, setShowAllFields] = useState(false);

  const activePreviewDir: "en-to-zh" | "zh-to-en" =
    direction === "both" ? previewSide : direction;
  const [imgQuery, setImgQuery] = useState(card.imageQuery || card.Meaning.split(";")[0] || "");
  const [searchingImgs, setSearchingImgs] = useState(false);
  const [regenWordBusy, setRegenWordBusy] = useState(false);
  const [regenSentBusy, setRegenSentBusy] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);

  // Direct manipulation horizontal drag-to-dismiss (§2, §3, §5, §6, §9)
  const x = useMotionValue(0);
  const dragState = useRef<{
    active: boolean;
    startClientX: number;
    startX: number;
    samples: Array<{ x: number; t: number }>;
  }>({ active: false, startClientX: 0, startX: 0, samples: [] });

  useEffect(() => {
    setImgQuery(card.imageQuery || card.Meaning.split(";")[0] || "");
  }, [card.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    x.stop(); // Interrupt any in-flight spring cleanly (§3)
    const now = performance.now();
    dragState.current = {
      active: true,
      startClientX: e.clientX,
      startX: x.get(),
      samples: [{ x: e.clientX, t: now }],
    };
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.current.active) return;
    const rawDelta = e.clientX - dragState.current.startClientX + dragState.current.startX;
    const width = sheetRef.current?.offsetWidth || 480;
    // Rubber-band if user drags left past the resting edge (x < 0)
    const nextX = rawDelta < 0 ? -rubberband(-rawDelta, width) : rawDelta;
    x.set(nextX);

    const now = performance.now();
    const samples = dragState.current.samples;
    samples.push({ x: e.clientX, t: now });
    // Keep last 100ms of samples for clean release velocity
    while (samples.length > 2 && now - samples[0].t > 100) {
      samples.shift();
    }
  };

  const handleHeaderPointerUp = () => {
    if (!dragState.current.active) return;
    dragState.current.active = false;
    const samples = dragState.current.samples;
    let velocity = 0;
    if (samples.length >= 2) {
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.004) {
        velocity = (last.x - first.x) / dt;
      }
    }
    const width = sheetRef.current?.offsetWidth || 480;
    const currentX = x.get();
    const projected = currentX + projectMomentum(velocity, 0.996);

    if (projected > width * 0.42 || currentX > width * 0.48) {
      // Dismiss along the exact same horizontal path, handing off release velocity (§5, §7)
      animate(x, width + 48, {
        type: "spring",
        bounce: 0,
        duration: 0.3,
        velocity,
        onComplete: onClose,
      });
    } else {
      // Snap back with gentle momentum-aware spring (§4)
      animate(x, 0, {
        type: "spring",
        bounce: Math.abs(velocity) > 350 ? 0.16 : 0,
        duration: 0.36,
        velocity,
      });
    }
  };

  const handleAiAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const instr = aiPrompt.trim();
    if (!instr || !hasAiKey || aiBusy) return;
    setAiBusy(true);
    setAiStatus(null);
    try {
      const res = await aiAdjustCard(card, instr, aiSettings);
      onUpdate({
        ...card,
        ...res.updates,
        aiFixedReason: res.summary,
      });
      setAiPrompt("");
      setAiStatus({ kind: "ok", text: res.summary });
    } catch (err) {
      setAiStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not adjust card",
      });
    } finally {
      setAiBusy(false);
    }
  };

  const setField = (key: keyof VocabCard, value: string) => {
    onUpdate({ ...card, [key]: value });
  };

  const selectImage = (filename: string) => {
    onUpdate({
      ...card,
      imageFile: filename,
      SentenceImage: filename ? `<img src="${filename}">` : "",
    });
  };

  const handleSearchImages = async () => {
    if (!imgQuery.trim()) return;
    setSearchingImgs(true);
    try {
      const { images: imgs, imageUrls } = await searchImages(imgQuery.trim(), 8);
      if (imgs.length > 0) {
        onUpdate({
          ...card,
          candidateImages: imgs,
          imageUrls: { ...(card.imageUrls || {}), ...imageUrls },
          imageQuery: imgQuery.trim(),
          imageFile: imgs[0],
          SentenceImage: `<img src="${imgs[0]}">`,
        });
      }
    } finally {
      setSearchingImgs(false);
    }
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImg(true);
    try {
      const res = await uploadImage(file);
      const nextCandidates = [
        res.filename,
        ...card.candidateImages.filter((c) => c !== res.filename),
      ].slice(0, 8);
      const nextDataUrls = res.dataUrl
        ? { ...(card.imageDataUrls || {}), [res.filename]: res.dataUrl }
        : card.imageDataUrls;
      onUpdate({
        ...card,
        imageFile: res.filename,
        SentenceImage: res.field,
        candidateImages: nextCandidates,
        imageDataUrls: nextDataUrls,
      });
    } finally {
      setUploadingImg(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleRegenWordAudio = async () => {
    if (!card.Simplified.trim()) return;
    setRegenWordBusy(true);
    try {
      const res = await regenerateAudio(card.Simplified, "word");
      onUpdate({
        ...card,
        audioFile: res.filename,
        Audio: res.field,
      });
    } finally {
      setRegenWordBusy(false);
    }
  };

  const handleRegenSentenceAudioAndPinyin = async () => {
    const rawSent = card.SentenceSimplified.replace(/<\/?b>/g, "").trim();
    if (!rawSent) return;
    setRegenSentBusy(true);
    try {
      const [audioRes, sentRes] = await Promise.all([
        regenerateAudio(rawSent, "sentence"),
        recomputeSentence(rawSent, card.Simplified, card.Traditional),
      ]);
      onUpdate({
        ...card,
        SentenceSimplified: sentRes.SentenceSimplified,
        SentenceTraditional: sentRes.SentenceTraditional,
        SentenceSimplifiedCloze: sentRes.SentenceSimplifiedCloze,
        SentenceTraditionalCloze: sentRes.SentenceTraditionalCloze,
        "SentencePinyin.1": sentRes["SentencePinyin.1"],
        "SentencePinyin.2": sentRes["SentencePinyin.2"],
        sentenceAudioFile: audioRes.filename,
        SentenceAudio: audioRes.field,
      });
    } finally {
      setRegenSentBusy(false);
    }
  };

  return (
    <>
      <motion.div
        className="sheet-scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.22 }}
        onClick={onClose}
      />

      <motion.aside
        ref={sheetRef}
        className="sheet-panel"
        style={{ x }}
        initial={{ x: "106%", opacity: 0.92 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: "106%", opacity: 0.92 }}
        transition={{ type: "spring", bounce: 0, duration: 0.36 }}
        aria-label="Card Inspector"
      >
        {/* Drag-to-dismiss header */}
        <div
          className="sheet-header"
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
        >
          <div>
            <h2 className="sheet-title">
              {card.Simplified} · {card["Pinyin.1"]}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn pressable"
            onClick={onClose}
            aria-label="Close inspector"
          >
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          {/* Live faithful Anki HSK Card Preview */}
          <div className="anki-preview-shell">
            <div className="anki-preview-top">
              <span className="anki-preview-tag">
                Anki Preview ·{" "}
                {activePreviewDir === "en-to-zh" ? "EN → 中文" : "中文 → EN"} ·{" "}
                {showBack ? "Back" : "Front"}
              </span>
              <div className="anki-preview-controls">
                {direction === "both" && (
                  <button
                    type="button"
                    className="anki-flip-btn pressable"
                    onClick={() =>
                      setPreviewSide((s) =>
                        s === "en-to-zh" ? "zh-to-en" : "en-to-zh"
                      )
                    }
                  >
                    {previewSide === "en-to-zh" ? "Card 1/2" : "Card 2/2"}
                  </button>
                )}
                <button
                  type="button"
                  className="anki-flip-btn pressable"
                  onClick={() => setShowBack((v) => !v)}
                >
                  Show {showBack ? "Front" : "Back"}
                </button>
              </div>
            </div>

            {activePreviewDir === "en-to-zh" ? (
              <>
                <div className="anki-pinyin">{card.Meaning}</div>
                <div className="anki-desc">{card["Part of speech"]}</div>
              </>
            ) : (
              <>
                <div className="anki-hanzi">{card.Simplified}</div>
                {showBack ? (
                  <div className="anki-pinyin">{card["Pinyin.1"]}</div>
                ) : (
                  <div className="anki-desc">{card["Part of speech"]}</div>
                )}
              </>
            )}

            {showBack && (
              <motion.div
                key={activePreviewDir}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: "spring", bounce: 0, duration: 0.26 }}
              >
                <hr className="anki-hr" />
                {activePreviewDir === "en-to-zh" ? (
                  <>
                    <div className="anki-pinyin">{card["Pinyin.1"]}</div>
                    <div className="anki-hanzi">{card.Simplified}</div>
                  </>
                ) : (
                  <>
                    <div className="anki-pinyin">{card.Meaning}</div>
                    <div className="anki-desc">{card["Part of speech"]}</div>
                  </>
                )}
                <hr className="anki-hr" />
                <div className="anki-sentence">
                  {renderBoldHtml(card.SentenceSimplified)}
                </div>
                <div className="anki-sentence-pinyin">
                  {card["SentencePinyin.1"]}
                </div>
                <div className="anki-sentence-meaning">
                  {card.SentenceMeaning}
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                  <AudioPill filename={card.audioFile} label="Word" />
                  <AudioPill filename={card.sentenceAudioFile} label="Sentence" />
                </div>
                {card.imageFile && (
                  <img
                    src={mediaUrl(card.imageFile)}
                    alt={card.Meaning}
                    className="anki-preview-img"
                  />
                )}
              </motion.div>
            )}
          </div>

          {/* Per-card AI Prompt (visible only when API key is configured) */}
          {hasAiKey && (
            <section className="ai-prompt-card">
              <form onSubmit={handleAiAdjust} className="ai-prompt-form">
                <Wand2 size={14} className="ai-prompt-icon" />
                <input
                  type="text"
                  className="ai-prompt-input"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Ask AI to adjust this card (e.g. simpler sentence, different context)…"
                  disabled={aiBusy}
                />
                <button
                  type="submit"
                  className="ai-prompt-send pressable"
                  disabled={!aiPrompt.trim() || aiBusy}
                  aria-label="Apply AI adjustment"
                >
                  {aiBusy ? <Loader2 size={14} className="spin" /> : <Send size={13} />}
                </button>
              </form>
              {aiStatus && (
                <p className={`ai-prompt-status${aiStatus.kind === "err" ? " err" : ""}`}>
                  {aiStatus.text}
                </p>
              )}
            </section>
          )}

          {/* Picture Picker */}
          <section>
            <h3 className="section-kicker">SentenceImage</h3>
            {card.candidateImages.length > 0 && (
              <div className="photo-grid">
                {card.candidateImages.map((fn) => (
                  <button
                    key={fn}
                    type="button"
                    className={`photo-tile pressable${
                      card.imageFile === fn ? " selected" : ""
                    }`}
                    onClick={() => selectImage(fn)}
                    title="Select photo"
                  >
                    <img src={mediaUrl(fn)} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            )}

            <div className="photo-search-row">
              <input
                type="text"
                className="field-input-sm"
                value={imgQuery}
                onChange={(e) => setImgQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSearchImages();
                  }
                }}
                placeholder="Search different photo…"
              />
              <button
                type="button"
                className="small-btn pressable"
                onClick={handleSearchImages}
                disabled={searchingImgs}
              >
                <Search size={14} />
                {searchingImgs ? "Finding…" : "Find"}
              </button>
              <button
                type="button"
                className="small-btn pressable"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingImg}
                title="Upload custom image"
              >
                <Upload size={14} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleUploadImage}
              />
            </div>
          </section>

          {/* Primary Editable Fields */}
          <section>
            <h3 className="section-kicker">Card Fields</h3>
            <div className="fields-grid">
              <div className="field-group">
                <label className="field-label">Simplified</label>
                <input
                  className="field-input-sm"
                  value={card.Simplified}
                  onChange={(e) => setField("Simplified", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">Pinyin.1</label>
                <input
                  className="field-input-sm"
                  value={card["Pinyin.1"]}
                  onChange={(e) => setField("Pinyin.1", e.target.value)}
                />
              </div>
              <div className="field-group full">
                <label className="field-label">Meaning (Front)</label>
                <input
                  className="field-input-sm"
                  value={card.Meaning}
                  onChange={(e) => setField("Meaning", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">Part of speech</label>
                <input
                  className="field-input-sm"
                  value={card["Part of speech"]}
                  onChange={(e) => setField("Part of speech", e.target.value)}
                />
              </div>
              <div className="field-group" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="small-btn pressable"
                  onClick={handleRegenWordAudio}
                  disabled={regenWordBusy}
                  style={{ height: 36, justifyContent: "center" }}
                >
                  <RefreshCw size={13} />
                  {regenWordBusy ? "Generating…" : "Regen Word Audio"}
                </button>
              </div>
              <div className="field-group full">
                <label className="field-label">SentenceSimplified</label>
                <input
                  className="field-input-sm"
                  value={card.SentenceSimplified}
                  onChange={(e) => setField("SentenceSimplified", e.target.value)}
                />
              </div>
              <div className="field-group full">
                <label className="field-label">SentencePinyin.1</label>
                <input
                  className="field-input-sm"
                  value={card["SentencePinyin.1"]}
                  onChange={(e) => setField("SentencePinyin.1", e.target.value)}
                />
              </div>
              <div className="field-group full">
                <label className="field-label">SentenceMeaning</label>
                <input
                  className="field-input-sm"
                  value={card.SentenceMeaning}
                  onChange={(e) => setField("SentenceMeaning", e.target.value)}
                />
              </div>
              <div className="field-group full">
                <button
                  type="button"
                  className="small-btn pressable"
                  onClick={handleRegenSentenceAudioAndPinyin}
                  disabled={regenSentBusy}
                  style={{ justifyContent: "center" }}
                >
                  <RefreshCw size={13} />
                  {regenSentBusy
                    ? "Syncing sentence…"
                    : "Re-sync Sentence Audio, Pinyin & Cloze"}
                </button>
              </div>
            </div>
          </section>

          {/* Progressive disclosure: remaining HSK schema fields (§16 Simplicity) */}
          <section>
            <button
              type="button"
              className="small-btn pressable"
              onClick={() => setShowAllFields((v) => !v)}
              style={{ width: "100%", justifyContent: "space-between" }}
            >
              <span>All 19 HSK Anki fields</span>
              {showAllFields ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showAllFields && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                transition={{ type: "spring", bounce: 0, duration: 0.3 }}
                className="fields-grid"
                style={{ marginTop: "0.75rem", overflow: "hidden" }}
              >
                <div className="field-group">
                  <label className="field-label">Key</label>
                  <input
                    className="field-input-sm"
                    value={card.Key}
                    onChange={(e) => setField("Key", e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Traditional</label>
                  <input
                    className="field-input-sm"
                    value={card.Traditional}
                    onChange={(e) => setField("Traditional", e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Pinyin.2</label>
                  <input
                    className="field-input-sm"
                    value={card["Pinyin.2"]}
                    onChange={(e) => setField("Pinyin.2", e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Homophone</label>
                  <input
                    className="field-input-sm"
                    value={card.Homophone}
                    onChange={(e) => setField("Homophone", e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Homograph</label>
                  <input
                    className="field-input-sm"
                    value={card.Homograph}
                    onChange={(e) => setField("Homograph", e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">SentencePinyin.2</label>
                  <input
                    className="field-input-sm"
                    value={card["SentencePinyin.2"]}
                    onChange={(e) => setField("SentencePinyin.2", e.target.value)}
                  />
                </div>
                <div className="field-group full">
                  <label className="field-label">SentenceTraditional</label>
                  <input
                    className="field-input-sm"
                    value={card.SentenceTraditional}
                    onChange={(e) => setField("SentenceTraditional", e.target.value)}
                  />
                </div>
                <div className="field-group full">
                  <label className="field-label">SentenceSimplifiedCloze</label>
                  <input
                    className="field-input-sm"
                    value={card.SentenceSimplifiedCloze}
                    onChange={(e) =>
                      setField("SentenceSimplifiedCloze", e.target.value)
                    }
                  />
                </div>
                <div className="field-group full">
                  <label className="field-label">SentenceTraditionalCloze</label>
                  <input
                    className="field-input-sm"
                    value={card.SentenceTraditionalCloze}
                    onChange={(e) =>
                      setField("SentenceTraditionalCloze", e.target.value)
                    }
                  />
                </div>
              </motion.div>
            )}
          </section>
        </div>
      </motion.aside>
    </>
  );
}
