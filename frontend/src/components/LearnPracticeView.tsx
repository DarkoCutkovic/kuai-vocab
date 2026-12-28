import {
  ArrowLeft,
  Check,
  Eye,
  RotateCcw,
  Trophy,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LearnCity, LearnProvince, LearnSubwayLine } from "../api";
import chinaMapRaw from "../data/chinaMap.json";
import { LearnSubwayMap } from "./LearnSubwayMap";

interface GeoMapFeature {
  name: string;
  center: [number, number];
  polygons: Array<Array<[number, number]>>;
}

const CHINA_FEATURES = (chinaMapRaw as { features: GeoMapFeature[] }).features;
const MAP_W = 860;
const MAP_H = 660;
const PAD = 24;
const LNG_MIN = 72.5;
const LNG_MAX = 136.0;
const LAT_MIN = 17.5;
const LAT_MAX = 54.0;

function projectLatLng(lat: number, lng: number): [number, number] {
  const usableW = MAP_W - PAD * 2;
  const usableH = MAP_H - PAD * 2;
  const x = PAD + ((lng - LNG_MIN) / (LNG_MAX - LNG_MIN)) * usableW;
  const y = PAD + ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * usableH;
  return [x, y];
}

const PROVINCE_PATHS = CHINA_FEATURES.map((feat) => ({
  name: feat.name,
  d: feat.polygons
    .filter((ring) => ring && ring.length >= 3)
    .map((ring) => {
      const pts = ring.map(([lng, lat]) => {
        const [x, y] = projectLatLng(lat, lng);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      return `M${pts.join("L")}Z`;
    })
    .join(""),
}));

type ProvinceMode = "name_to_loc" | "loc_to_name";
type CityMode = "name_to_loc" | "loc_to_name";
type SubwayMode = "line_to_details" | "stop_to_lines" | "name_to_map";
type PracticeMode = ProvinceMode | CityMode | SubwayMode;

interface InterchangeStopItem {
  id: string;
  zh: string;
  pinyin: string;
  en: string;
  lines: Array<{
    id: string;
    name: string;
    zh: string;
    color: string;
    endpoints: string;
  }>;
}

function shuffleIds(ids: string[]): string[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatLineEndpoints(ln: LearnSubwayLine): string {
  if (ln.is_loop) {
    return `Loop · Hub: ${ln.start_station.zh} (${ln.start_station.en})`;
  }
  return `${ln.start_station.zh} (${ln.start_station.en}) ↔ ${ln.end_station.zh} (${ln.end_station.en})`;
}

export interface LearnPracticeViewProps {
  category: "provinces" | "cities" | "subway";
  provinces: LearnProvince[];
  cities: LearnCity[];
  subwayLines: LearnSubwayLine[];
  regionFilterLabel?: string;
  onBack: () => void;
}

export function LearnPracticeView({
  category,
  provinces,
  cities,
  subwayLines,
  regionFilterLabel,
  onBack,
}: LearnPracticeViewProps) {
  const modeOptions = useMemo<Array<{ value: PracticeMode; label: string }>>(() => {
    if (category === "provinces") {
      return [
        { value: "name_to_loc", label: "Name → Location" },
        { value: "loc_to_name", label: "Map → Name" },
      ];
    }
    if (category === "cities") {
      return [
        { value: "name_to_loc", label: "Name → Location" },
        { value: "loc_to_name", label: "Map → Name" },
      ];
    }
    return [
      { value: "line_to_details", label: "Line → Details" },
      { value: "stop_to_lines", label: "Stop → Lines" },
      { value: "name_to_map", label: "Line Name → Map" },
    ];
  }, [category]);

  const [mode, setMode] = useState<PracticeMode>(modeOptions[0].value);
  useEffect(() => {
    setMode(modeOptions[0].value);
  }, [category, modeOptions]);

  // Build deduplicated interchange stations for subway "stop_to_lines" mode
  const interchangeStops = useMemo<InterchangeStopItem[]>(() => {
    const byId = new Map(subwayLines.map((l) => [l.id, l]));
    const map = new Map<string, InterchangeStopItem>();
    for (const ln of subwayLines) {
      for (const st of ln.stations) {
        if (!st.intersections || st.intersections.length === 0) continue;
        if (map.has(st.zh)) continue;
        const lineIds = [ln.id, ...st.intersections.map((x) => x.line_id)];
        const uniqueIds = Array.from(new Set(lineIds));
        const lines = uniqueIds
          .map((id) => byId.get(id))
          .filter((x): x is LearnSubwayLine => Boolean(x))
          .map((x) => ({
            id: x.id,
            name: x.name,
            zh: x.zh,
            color: x.color,
            endpoints: formatLineEndpoints(x),
          }));
        map.set(st.zh, {
          id: st.zh,
          zh: st.zh,
          pinyin: st.pinyin,
          en: st.en,
          lines,
        });
      }
    }
    return Array.from(map.values());
  }, [subwayLines]);

  const provinceById = useMemo(
    () => new Map(provinces.map((p) => [p.id, p])),
    [provinces]
  );
  const provinceByMapName = useMemo(
    () => new Map(provinces.map((p) => [p.map_name, p])),
    [provinces]
  );
  const cityById = useMemo(() => new Map(cities.map((c) => [c.id, c])), [cities]);
  const lineById = useMemo(
    () => new Map(subwayLines.map((l) => [l.id, l])),
    [subwayLines]
  );
  const stopById = useMemo(
    () => new Map(interchangeStops.map((s) => [s.id, s])),
    [interchangeStops]
  );

  // Full candidate ID pool for the current category + mode
  const fullPoolIds = useMemo(() => {
    if (category === "provinces") return provinces.map((p) => p.id);
    if (category === "cities") return cities.map((c) => c.id);
    if (mode === "stop_to_lines") return interchangeStops.map((s) => s.id);
    return subwayLines.map((l) => l.id);
  }, [category, mode, provinces, cities, subwayLines, interchangeStops]);

  const defaultSize: number | "all" = fullPoolIds.length > 34 ? 20 : "all";
  const [sessionSize, setSessionSize] = useState<number | "all">(defaultSize);

  useEffect(() => {
    setSessionSize(fullPoolIds.length > 34 ? 20 : "all");
  }, [category, mode, fullPoolIds.length]);

  const [queue, setQueue] = useState<string[]>([]);
  const [sessionIds, setSessionIds] = useState<string[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [revealed, setRevealed] = useState(false);
  const [stats, setStats] = useState({ right: 0, wrong: 0 });

  // Optional personal guess states (never enforced or graded by the system)
  const [guessProvId, setGuessProvId] = useState<string | null>(null);
  const [guessCityPt, setGuessCityPt] = useState<[number, number] | null>(null);
  const [guessLineId, setGuessLineId] = useState<string | null>(null);
  const citySvgRef = useRef<SVGSVGElement | null>(null);

  const startSession = useCallback(
    (pool: string[], size: number | "all") => {
      const shuffled = shuffleIds(pool);
      const picked = size === "all" ? shuffled : shuffled.slice(0, Math.min(size, shuffled.length));
      setSessionIds(picked);
      setQueue(picked);
      setProgress({});
      setRevealed(false);
      setStats({ right: 0, wrong: 0 });
      setGuessProvId(null);
      setGuessCityPt(null);
      setGuessLineId(null);
    },
    []
  );

  useEffect(() => {
    startSession(fullPoolIds, sessionSize);
  }, [fullPoolIds, sessionSize, startSession]);

  const currentId = queue[0] ?? null;
  const currentCount = currentId ? progress[currentId] || 0 : 0;
  const masteredCount = useMemo(
    () => sessionIds.filter((id) => (progress[id] || 0) >= 2).length,
    [sessionIds, progress]
  );

  const handleReveal = useCallback(() => {
    if (!currentId || revealed) return;
    setRevealed(true);
  }, [currentId, revealed]);

  const handleGrade = useCallback(
    (isRight: boolean) => {
      if (!currentId || !revealed) return;
      const rest = queue.slice(1);
      if (isRight) {
        const nextCount = (progress[currentId] || 0) + 1;
        setProgress((prev) => ({ ...prev, [currentId]: nextCount }));
        setStats((prev) => ({ ...prev, right: prev.right + 1 }));
        if (nextCount >= 2) {
          setQueue(rest);
        } else {
          const insertIdx = Math.min(4, rest.length);
          const nextQueue = [...rest];
          nextQueue.splice(insertIdx, 0, currentId);
          setQueue(nextQueue);
        }
      } else {
        setProgress((prev) => ({ ...prev, [currentId]: 0 }));
        setStats((prev) => ({ ...prev, wrong: prev.wrong + 1 }));
        const insertIdx = Math.min(2, rest.length);
        const nextQueue = [...rest];
        nextQueue.splice(insertIdx, 0, currentId);
        setQueue(nextQueue);
      }
      setRevealed(false);
      setGuessProvId(null);
      setGuessCityPt(null);
      setGuessLineId(null);
    },
    [currentId, revealed, queue, progress]
  );

  // Keyboard shortcuts: Space/Enter reveal, 1 missed, 2 got it right
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!currentId) return;
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        handleReveal();
      } else if (revealed && e.key === "1") {
        e.preventDefault();
        handleGrade(false);
      } else if (revealed && e.key === "2") {
        e.preventDefault();
        handleGrade(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentId, revealed, handleReveal, handleGrade]);

  const handleCityMapClick = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (category !== "cities" || mode !== "name_to_loc" || revealed) return;
      const svg = citySvgRef.current;
      if (!svg) return;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const local = pt.matrixTransform(ctm.inverse());
      setGuessCityPt([local.x, local.y]);
    },
    [category, mode, revealed]
  );

  const categoryTitle =
    category === "provinces"
      ? "Provinces Practice"
      : category === "cities"
      ? "Cities Practice"
      : "Beijing Subway Practice";

  const backLabel =
    category === "provinces"
      ? "Back to Provinces"
      : category === "cities"
      ? "Back to Cities"
      : "Back to Subway Map";

  const currentProv = category === "provinces" && currentId ? provinceById.get(currentId) || null : null;
  const currentCity = category === "cities" && currentId ? cityById.get(currentId) || null : null;
  const currentLine =
    category === "subway" && mode !== "stop_to_lines" && currentId
      ? lineById.get(currentId) || null
      : null;
  const currentStop =
    category === "subway" && mode === "stop_to_lines" && currentId
      ? stopById.get(currentId) || null
      : null;

  const progressPct =
    sessionIds.length > 0 ? Math.round((masteredCount / sessionIds.length) * 100) : 0;

  const totalChecks = stats.right + stats.wrong;
  const accuracyPct = totalChecks > 0 ? Math.round((stats.right / totalChecks) * 100) : 0;

  return (
    <div className="learn-shell learn-practice-shell">
      <div className="learn-subpage-bar">
        <button
          type="button"
          className="learn-back-btn pressable"
          onClick={onBack}
        >
          <ArrowLeft size={15} />
          <span>{backLabel}</span>
        </button>

        <div className="learn-subpage-actions">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => startSession(fullPoolIds, sessionSize)}
            title="Restart and shuffle session"
          >
            <RotateCcw size={14} />
            <span>Shuffle</span>
          </button>
        </div>
      </div>

      <header className="learn-practice-header">
        <div>
          <h1 className="learn-title">{categoryTitle}</h1>
          <p className="learn-subtitle">
            Self-graded active recall — reveal the answer and mark yourself right twice to master each item.
            {regionFilterLabel ? ` (Filtered: ${regionFilterLabel})` : ""}
          </p>
        </div>

        <div className="learn-practice-progress-wrap">
          <div className="learn-practice-progress-meta">
            <span>
              Mastered <strong>{masteredCount}</strong> / {sessionIds.length}
            </span>
            <span className="learn-practice-progress-pct">{progressPct}%</span>
          </div>
          <div className="learn-practice-progress-bar" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
            <div className="learn-practice-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      </header>

      {/* Mode Switcher & Session Size */}
      <div className="learn-cal-toolbar">
        <div
          className={`learn-seg learn-practice-modes${modeOptions.length === 3 ? " is-three" : ""}`}
          role="tablist"
          aria-label="Practice direction"
        >
          {modeOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={mode === opt.value}
              className={`learn-seg-btn${mode === opt.value ? " active" : ""}`}
              onClick={() => setMode(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {fullPoolIds.length > 10 && (
          <div className="learn-chip-row" aria-label="Session size">
            {([10, 20, "all"] as const).map((sz) => {
              if (typeof sz === "number" && sz >= fullPoolIds.length) return null;
              const active = sessionSize === sz;
              return (
                <button
                  key={String(sz)}
                  type="button"
                  className={`learn-chip pressable${active ? " active" : ""}`}
                  onClick={() => setSessionSize(sz)}
                >
                  {sz === "all" ? `All (${fullPoolIds.length})` : `${sz} items`}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Completion State */}
      {sessionIds.length > 0 && queue.length === 0 ? (
        <section className="learn-practice-complete">
          <div className="learn-practice-trophy">
            <Trophy size={28} strokeWidth={1.8} />
          </div>
          <h2>All {sessionIds.length} items mastered!</h2>
          <p>
            Every item in this session was recalled correctly twice (2×).
          </p>
          <div className="learn-practice-stats-row">
            <div className="learn-practice-stat">
              <strong>{accuracyPct}%</strong>
              <span>Self-rated accuracy</span>
            </div>
            <div className="learn-practice-stat">
              <strong>{totalChecks}</strong>
              <span>Total checks</span>
            </div>
            <div className="learn-practice-stat">
              <strong>{stats.right} / {stats.wrong}</strong>
              <span>Right / Missed</span>
            </div>
          </div>
          <div className="learn-practice-complete-actions">
            <button
              type="button"
              className="learn-practice-reveal-btn pressable"
              onClick={() => startSession(fullPoolIds, sessionSize)}
            >
              <RotateCcw size={15} />
              <span>Practice Again</span>
            </button>
            {modeOptions.length > 1 && (
              <button
                type="button"
                className="learn-secondary-btn pressable"
                onClick={() => {
                  const idx = modeOptions.findIndex((o) => o.value === mode);
                  setMode(modeOptions[(idx + 1) % modeOptions.length].value);
                }}
              >
                Switch Direction
              </button>
            )}
            <button
              type="button"
              className="learn-secondary-btn pressable"
              onClick={onBack}
            >
              {backLabel}
            </button>
          </div>
        </section>
      ) : (
        <div className="learn-practice-grid">
          {/* LEFT: Visual Map Stage */}
          <div className="learn-map-card learn-practice-map-card">
            {category === "provinces" && currentProv && (
              <svg
                viewBox={`0 0 ${MAP_W} ${MAP_H}`}
                className="learn-china-svg"
                role="img"
                aria-label="China provinces practice map"
              >
                {PROVINCE_PATHS.map((feat) => {
                  const prov = provinceByMapName.get(feat.name);
                  const isTarget = Boolean(prov && prov.id === currentProv.id);
                  const showTarget = isTarget && (mode === "loc_to_name" || revealed);
                  const isGuess = Boolean(
                    !revealed &&
                      mode === "name_to_loc" &&
                      prov &&
                      prov.id === guessProvId
                  );
                  const isWrongGuess = Boolean(
                    revealed &&
                      mode === "name_to_loc" &&
                      prov &&
                      prov.id === guessProvId &&
                      prov.id !== currentProv.id
                  );

                  let fill = "var(--learn-map-land)";
                  let cls = "learn-prov-path";
                  if (showTarget) {
                    fill = "var(--accent)";
                    cls += " is-selected";
                  } else if (isWrongGuess) {
                    fill = "rgba(255, 69, 58, 0.38)";
                  } else if (isGuess) {
                    fill = "rgba(14, 165, 233, 0.35)";
                  }

                  return (
                    <path
                      key={feat.name}
                      d={feat.d}
                      fill={fill}
                      className={cls}
                      style={{
                        cursor:
                          mode === "name_to_loc" && !revealed ? "pointer" : "default",
                      }}
                      onClick={() => {
                        if (mode === "name_to_loc" && !revealed && prov) {
                          setGuessProvId(prov.id);
                        }
                      }}
                    />
                  );
                })}

                {(revealed || mode === "loc_to_name") &&
                  (() => {
                    const [cx, cy] = projectLatLng(currentProv.lat, currentProv.lng);
                    return (
                      <g pointerEvents="none">
                        <circle cx={cx} cy={cy} r={14} className="learn-sel-halo" />
                        <circle cx={cx} cy={cy} r={5.5} className="learn-sel-dot" />
                      </g>
                    );
                  })()}
              </svg>
            )}

            {category === "cities" && currentCity && (
              <svg
                ref={citySvgRef}
                viewBox={`0 0 ${MAP_W} ${MAP_H}`}
                className="learn-china-svg"
                style={{
                  cursor: mode === "name_to_loc" && !revealed ? "crosshair" : "default",
                }}
                onPointerDown={handleCityMapClick}
                role="img"
                aria-label="China cities practice map"
              >
                {PROVINCE_PATHS.map((feat) => {
                  const isTargetProv =
                    (revealed || mode === "loc_to_name") &&
                    currentCity.province &&
                    feat.name
                      .toLowerCase()
                      .includes(currentCity.province.toLowerCase().split(" ")[0]);
                  return (
                    <path
                      key={feat.name}
                      d={feat.d}
                      className={`learn-prov-path is-city-bg${
                        isTargetProv ? " is-city-prov" : ""
                      }`}
                    />
                  );
                })}

                {guessCityPt && (
                  <g pointerEvents="none">
                    <circle
                      cx={guessCityPt[0]}
                      cy={guessCityPt[1]}
                      r={10}
                      fill="rgba(14, 165, 233, 0.22)"
                      stroke="#0ea5e9"
                      strokeWidth={1.6}
                    />
                    <circle
                      cx={guessCityPt[0]}
                      cy={guessCityPt[1]}
                      r={4.5}
                      fill="#0ea5e9"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                  </g>
                )}

                {(revealed || mode === "loc_to_name") &&
                  (() => {
                    const [cx, cy] = projectLatLng(currentCity.lat, currentCity.lng);
                    return (
                      <g pointerEvents="none">
                        <circle cx={cx} cy={cy} r={16} className="learn-sel-halo" />
                        <circle cx={cx} cy={cy} r={7} className="learn-sel-dot" />
                        {revealed && (
                          <text
                            x={cx}
                            y={cy - 14}
                            textAnchor="middle"
                            className="learn-city-pin-label"
                          >
                            {currentCity.en}
                          </text>
                        )}
                      </g>
                    );
                  })()}
              </svg>
            )}

            {category === "subway" && mode === "line_to_details" && currentLine && (
              <LearnSubwayMap
                selectedLineId={revealed ? currentLine.id : null}
                neutralHighlightId={!revealed ? currentLine.id : null}
                interactive={false}
                dimUnselected={true}
                showLineLabels={false}
                heightMode="practice"
              />
            )}

            {category === "subway" && mode === "stop_to_lines" && currentStop && (
              <LearnSubwayMap
                highlightedLineIds={
                  revealed ? currentStop.lines.map((l) => l.id) : undefined
                }
                interactive={false}
                dimUnselected={revealed}
                showLineLabels={false}
                heightMode="practice"
              />
            )}

            {category === "subway" && mode === "name_to_map" && currentLine && (
              <LearnSubwayMap
                selectedLineId={revealed ? currentLine.id : null}
                guessLineId={guessLineId}
                interactive={!revealed}
                dimUnselected={revealed}
                showLineLabels={false}
                onSelectLine={(id) => {
                  if (!revealed) setGuessLineId(id);
                }}
                heightMode="practice"
              />
            )}

            <div className="learn-map-footer">
              <span className="learn-map-caption">
                {!revealed
                  ? mode === "name_to_loc"
                    ? category === "provinces"
                      ? "Optional: click a province to mark your guess, then reveal."
                      : "Optional: tap the map to drop your guess pin, then reveal."
                    : mode === "name_to_map"
                    ? "Optional: tap a subway line on the map, then reveal."
                    : mode === "stop_to_lines"
                    ? "Intersecting lines highlight on reveal."
                    : "Line is shown in neutral blue until revealed."
                  : "Compare your recall with the highlighted answer."}
              </span>
            </div>
          </div>

          {/* RIGHT: Prompt + Reveal + Self-Grade Card */}
          <aside className="learn-practice-card">
            <div className="learn-practice-card-top">
              <span className="learn-meta-kicker">
                {modeOptions.find((o) => o.value === mode)?.label}
              </span>
              <div
                className="learn-practice-pips"
                title={`${currentCount} of 2 correct needed to master this item`}
              >
                <span className={`learn-practice-pip${currentCount >= 1 ? " is-done" : ""}`} />
                <span className={`learn-practice-pip${currentCount >= 2 ? " is-done" : ""}`} />
                <span className="learn-practice-pip-label">{currentCount}/2</span>
              </div>
            </div>

            {/* Prompt Block */}
            <div className="learn-practice-prompt">
              {category === "provinces" && currentProv && (
                mode === "name_to_loc" ? (
                  <>
                    <div className="learn-detail-zh">{currentProv.zh}</div>
                    <div className="learn-detail-py">{currentProv.pinyin}</div>
                    <h2 className="learn-detail-en">{currentProv.en}</h2>
                    <p className="learn-practice-hint">Where is this province on the map?</p>
                  </>
                ) : (
                  <>
                    <h2 className="learn-practice-ask">Which province is highlighted?</h2>
                    <p className="learn-practice-hint">Try recalling its Chinese name, English name, and capital.</p>
                  </>
                )
              )}

              {category === "cities" && currentCity && (
                mode === "name_to_loc" ? (
                  <>
                    <div className="learn-detail-zh">{currentCity.zh}</div>
                    <div className="learn-detail-py">{currentCity.pinyin}</div>
                    <h2 className="learn-detail-en">{currentCity.en}</h2>
                    <p className="learn-practice-hint">Where is this city located on the map?</p>
                  </>
                ) : (
                  <>
                    <h2 className="learn-practice-ask">Which city is pinned?</h2>
                    <p className="learn-practice-hint">Try recalling its Chinese name, English name, and province.</p>
                  </>
                )
              )}

              {category === "subway" && mode === "line_to_details" && currentLine && (
                <>
                  <h2 className="learn-practice-ask">Identify the highlighted line</h2>
                  <p className="learn-practice-hint">
                    Recall its name, start &amp; end stations, and key intersecting stops &amp; their lines.
                  </p>
                </>
              )}

              {category === "subway" && mode === "stop_to_lines" && currentStop && (
                <>
                  <div className="learn-detail-zh">{currentStop.zh}</div>
                  <div className="learn-detail-py">{currentStop.pinyin}</div>
                  <h2 className="learn-detail-en">{currentStop.en}</h2>
                  <p className="learn-practice-hint">
                    Which {currentStop.lines.length} train lines intersect at this stop?
                  </p>
                </>
              )}

              {category === "subway" && mode === "name_to_map" && currentLine && (
                <>
                  <div className="learn-detail-zh">{currentLine.zh}</div>
                  <h2 className="learn-detail-en">{currentLine.name}</h2>
                  <p className="learn-practice-hint">
                    Find and tap this line on the Beijing Subway map.
                  </p>
                </>
              )}
            </div>

            {/* Revealed Answer Block */}
            {revealed && (
              <div className="learn-practice-answer">
                <span className="learn-meta-kicker">Answer</span>

                {category === "provinces" && currentProv && (
                  <div className="learn-practice-answer-body">
                    <div className="learn-practice-ans-title">
                      <strong>{currentProv.zh}</strong>
                      <span>{currentProv.pinyin}</span>
                      <span className="learn-dot-sep">·</span>
                      <span>{currentProv.en}</span>
                    </div>
                    <div className="learn-kv-grid">
                      <div className="learn-kv-item">
                        <span className="learn-meta-kicker">Capital / Seat</span>
                        <strong>{currentProv.capital_en}</strong>
                        <span>{currentProv.capital_zh}</span>
                      </div>
                      <div className="learn-kv-item">
                        <span className="learn-meta-kicker">Abbr · Region</span>
                        <strong>{currentProv.abbr}</strong>
                        <span>{currentProv.region}</span>
                      </div>
                    </div>
                  </div>
                )}

                {category === "cities" && currentCity && (
                  <div className="learn-practice-answer-body">
                    <div className="learn-practice-ans-title">
                      <strong>{currentCity.zh}</strong>
                      <span>{currentCity.pinyin}</span>
                      <span className="learn-dot-sep">·</span>
                      <span>{currentCity.en}</span>
                    </div>
                    <div className="learn-kv-grid">
                      <div className="learn-kv-item">
                        <span className="learn-meta-kicker">Province</span>
                        <strong>{currentCity.province}</strong>
                        <span>{currentCity.province_zh}</span>
                      </div>
                      <div className="learn-kv-item">
                        <span className="learn-meta-kicker">Region</span>
                        <strong>{currentCity.region}</strong>
                        <span>{currentCity.region_zh}</span>
                      </div>
                    </div>
                    <p className="learn-practice-fact">{currentCity.fact}</p>
                  </div>
                )}

                {category === "subway" && mode === "line_to_details" && currentLine && (
                  <div className="learn-practice-answer-body">
                    <div className="learn-subway-line-badge-row">
                      <span
                        className="learn-subway-color-pill"
                        style={{ background: currentLine.color }}
                      >
                        {currentLine.zh}
                      </span>
                      <strong className="learn-practice-line-name">{currentLine.name}</strong>
                    </div>

                    <div className="learn-subway-endpoints is-compact">
                      <div className="learn-subway-ep">
                        <span className="learn-meta-kicker">
                          {currentLine.is_loop ? "Loop Hub" : "Start"}
                        </span>
                        <strong>{currentLine.start_station.zh}</strong>
                        <span>{currentLine.start_station.en}</span>
                      </div>
                      <span className="learn-subway-ep-arrow">
                        {currentLine.is_loop ? "↻" : "→"}
                      </span>
                      <div className="learn-subway-ep">
                        <span className="learn-meta-kicker">
                          {currentLine.is_loop ? "Route" : "End"}
                        </span>
                        <strong>
                          {currentLine.is_loop ? "Circular Loop" : currentLine.end_station.zh}
                        </strong>
                        <span>
                          {currentLine.is_loop
                            ? `${currentLine.station_count} stops`
                            : currentLine.end_station.en}
                        </span>
                      </div>
                    </div>

                    <div className="learn-practice-xfer-block">
                      <span className="learn-meta-kicker">
                        Intersections ({currentLine.interchange_count})
                      </span>
                      <div className="learn-practice-xfer-list">
                        {currentLine.stations
                          .filter((s) => s.intersections.length > 0)
                          .map((st) => (
                            <div key={st.zh} className="learn-practice-xfer-row">
                              <div className="learn-practice-xfer-stop">
                                <strong>{st.zh}</strong>
                                <span>{st.en}</span>
                              </div>
                              <div className="learn-practice-xfer-badges">
                                {st.intersections.map((x) => (
                                  <span
                                    key={x.line_id}
                                    className="learn-subway-mini-badge"
                                    style={{ background: x.color }}
                                  >
                                    {x.zh.replace(/\s*\/\s*.+$/, "")}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                )}

                {category === "subway" && mode === "stop_to_lines" && currentStop && (
                  <div className="learn-practice-answer-body">
                    <div className="learn-practice-xfer-lines">
                      {currentStop.lines.map((ln) => (
                        <div key={ln.id} className="learn-practice-line-row">
                          <span
                            className="learn-subway-color-pill"
                            style={{ background: ln.color }}
                          >
                            {ln.zh}
                          </span>
                          <div className="learn-practice-line-info">
                            <strong>{ln.name}</strong>
                            <span>{ln.endpoints}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {category === "subway" && mode === "name_to_map" && currentLine && (
                  <div className="learn-practice-answer-body">
                    <div className="learn-subway-line-badge-row">
                      <span
                        className="learn-subway-color-pill"
                        style={{ background: currentLine.color }}
                      >
                        {currentLine.zh}
                      </span>
                      <strong className="learn-practice-line-name">{currentLine.name}</strong>
                    </div>
                    <div className="learn-subway-endpoints is-compact">
                      <div className="learn-subway-ep">
                        <span className="learn-meta-kicker">
                          {currentLine.is_loop ? "Loop Hub" : "Start"}
                        </span>
                        <strong>{currentLine.start_station.zh}</strong>
                        <span>{currentLine.start_station.en}</span>
                      </div>
                      <span className="learn-subway-ep-arrow">
                        {currentLine.is_loop ? "↻" : "→"}
                      </span>
                      <div className="learn-subway-ep">
                        <span className="learn-meta-kicker">
                          {currentLine.is_loop ? "Route" : "End"}
                        </span>
                        <strong>
                          {currentLine.is_loop ? "Circular Loop" : currentLine.end_station.zh}
                        </strong>
                        <span>
                          {currentLine.is_loop
                            ? `${currentLine.station_count} stops`
                            : currentLine.end_station.en}
                        </span>
                      </div>
                    </div>
                    <p className="learn-practice-fact">{currentLine.fact}</p>
                    {guessLineId && guessLineId !== currentLine.id && (
                      <p className="learn-practice-compare-note">
                        Dashed red line shows your tap · official color shows the right line.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Action Area */}
            <div className="learn-practice-actions">
              {!revealed ? (
                <button
                  type="button"
                  className="learn-practice-reveal-btn pressable"
                  onClick={handleReveal}
                >
                  <Eye size={16} />
                  <span>Reveal Answer</span>
                  <kbd className="learn-kbd">Space</kbd>
                </button>
              ) : (
                <div className="learn-practice-grade-row">
                  <button
                    type="button"
                    className="learn-practice-btn-miss pressable"
                    onClick={() => handleGrade(false)}
                  >
                    <X size={16} strokeWidth={2.4} />
                    <span>Missed It</span>
                    <kbd className="learn-kbd">1</kbd>
                  </button>
                  <button
                    type="button"
                    className="learn-practice-btn-hit pressable"
                    onClick={() => handleGrade(true)}
                  >
                    <Check size={16} strokeWidth={2.5} />
                    <span>Got It Right</span>
                    <kbd className="learn-kbd">2</kbd>
                  </button>
                </div>
              )}
              <div className="learn-practice-queue-foot">
                <span>{queue.length} remaining in queue</span>
                {currentCount === 1 && (
                  <span className="learn-practice-almost">1 more right to finish!</span>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
