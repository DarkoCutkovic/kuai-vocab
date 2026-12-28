import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Eye,
  EyeOff,
  GraduationCap,
  Landmark,
  Loader2,
  Map as MapIcon,
  MapPin,
  MessageCircle,
  Search,
  Send,
  TrainFront,
  Users,
  Utensils,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  exportLearnApkg,
  fetchLearnChengyu,
  fetchLearnCities,
  fetchLearnHistory,
  fetchLearnHolidays,
  fetchLearnMenus,
  fetchLearnProvinces,
  fetchLearnSubway,
  fetchSpeakAudioUrl,
  type LearnCategory,
  type LearnChengyu,
  type LearnCity,
  type LearnHistoryEvent,
  type LearnHoliday,
  type LearnMenu,
  type LearnProvince,
  type LearnSubwayLine,
} from "../api";
import chinaMapRaw from "../data/chinaMap.json";
import { HoverChineseTokens } from "./HoverChineseTokens";
import { LearnPracticeView } from "./LearnPracticeView";
import { LearnSubwayMap } from "./LearnSubwayMap";

interface GeoMapFeature {
  name: string;
  center: [number, number];
  polygons: Array<Array<[number, number]>>;
}

interface LearnWorkspaceProps {
  onTalkWithAi?: (promptText: string) => void;
  onQueueAnkiCard?: (word: string, sentence: string, origin: string) => void;
  queuedAnkiWords?: Set<string>;
}

type LearnView =
  | { kind: "catalogue" }
  | { kind: "provinces" }
  | { kind: "province_detail"; provinceId: string }
  | { kind: "cities" }
  | { kind: "city_detail"; cityId: string }
  | { kind: "subway" }
  | { kind: "practice"; category: "provinces" | "cities" | "subway" }
  | { kind: "history" }
  | { kind: "chengyu" }
  | { kind: "holidays" }
  | { kind: "menus" };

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

function buildFeaturePath(polygons: Array<Array<[number, number]>>): string {
  return polygons
    .filter((ring) => ring && ring.length >= 3)
    .map((ring) => {
      const pts = ring.map(([lng, lat]) => {
        const [x, y] = projectLatLng(lat, lng);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      return `M${pts.join("L")}Z`;
    })
    .join("");
}

const PROVINCE_PATHS = CHINA_FEATURES.map((feat) => ({
  name: feat.name,
  d: buildFeaturePath(feat.polygons),
}));

// Official 7 Geographical Regions of China (中国七大地理分区)
const OFFICIAL_REGIONS = [
  "North China",
  "Northeast China",
  "East China",
  "Central China",
  "South China",
  "Southwest China",
  "Northwest China",
] as const;

const REGION_TINTS: Record<string, string> = {
  "North China": "rgba(0, 113, 227, 0.14)",
  "Northeast China": "rgba(14, 165, 233, 0.15)",
  "East China": "rgba(16, 185, 129, 0.14)",
  "Central China": "rgba(236, 72, 153, 0.13)",
  "South China": "rgba(245, 158, 11, 0.14)",
  "Southwest China": "rgba(168, 85, 247, 0.14)",
  "Northwest China": "rgba(234, 88, 12, 0.13)",
};

const ERA_ORDER = [
  "Ancient",
  "Early Imperial",
  "Golden Ages",
  "Late Imperial",
  "Modern China",
];

const ERA_COLORS: Record<string, string> = {
  Ancient: "#d97706",
  "Early Imperial": "#4f46e5",
  "Golden Ages": "#059669",
  "Late Imperial": "#e11d48",
  "Modern China": "#0071e3",
};

const DYNASTY_ORDER = [
  "Xia, Shang & Zhou",
  "Qin & Han",
  "Wei, Jin & Sui",
  "Tang Dynasty",
  "Song & Yuan",
  "Ming Dynasty",
  "Qing Dynasty",
  "Modern China",
];

const DYNASTY_COLORS: Record<string, string> = {
  "Xia, Shang & Zhou": "#d97706",
  "Qin & Han": "#4f46e5",
  "Wei, Jin & Sui": "#7c3aed",
  "Tang Dynasty": "#059669",
  "Song & Yuan": "#0d9488",
  "Ming Dynasty": "#e11d48",
  "Qing Dynasty": "#be123c",
  "Modern China": "#0071e3",
};

// ---------------------------------------------------------------------------
// Memoized zero-hover-rerender SVG Map Components
// ---------------------------------------------------------------------------

interface ChinaProvincesMapProps {
  provinceByMapName: Map<string, LearnProvince>;
  filteredIds: Set<string>;
  selectedProvId: string | null;
  selectedLatLng: [number, number] | null;
  onSelectProvince: (id: string) => void;
}

const ChinaProvincesMap = React.memo(function ChinaProvincesMap({
  provinceByMapName,
  filteredIds,
  selectedProvId,
  selectedLatLng,
  onSelectProvince,
}: ChinaProvincesMapProps) {
  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="learn-china-svg"
      role="img"
      aria-label="Interactive map of China's 34 provincial divisions"
    >
      {PROVINCE_PATHS.map((feat) => {
        const prov = provinceByMapName.get(feat.name);
        const isSelected = Boolean(prov && prov.id === selectedProvId);
        const inFilter = Boolean(prov && filteredIds.has(prov.id));
        const fill = isSelected
          ? "var(--accent)"
          : !inFilter
          ? "var(--learn-map-muted)"
          : REGION_TINTS[prov?.region || ""] || "var(--learn-map-land)";

        return (
          <path
            key={feat.name}
            d={feat.d}
            fill={fill}
            className={`learn-prov-path${isSelected ? " is-selected" : ""}${
              inFilter ? "" : " is-dim"
            }`}
            tabIndex={prov ? 0 : -1}
            role="button"
            aria-label={
              prov ? `${prov.en} (${prov.zh}), capital ${prov.capital_en}` : feat.name
            }
            aria-pressed={isSelected}
            onClick={() => {
              if (prov) onSelectProvince(prov.id);
            }}
            onKeyDown={(e) => {
              if (prov && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                onSelectProvince(prov.id);
              }
            }}
          >
            {prov && (
              <title>
                {prov.en} · {prov.zh} ({prov.pinyin}) — Capital: {prov.capital_en}
              </title>
            )}
          </path>
        );
      })}
      {selectedLatLng &&
        (() => {
          const [cx, cy] = projectLatLng(selectedLatLng[0], selectedLatLng[1]);
          return (
            <g pointerEvents="none">
              <circle cx={cx} cy={cy} r={14} className="learn-sel-halo" />
              <circle cx={cx} cy={cy} r={5.5} className="learn-sel-dot" />
            </g>
          );
        })()}
    </svg>
  );
});

interface ChinaCitiesMapProps {
  cities: LearnCity[];
  selectedCity: LearnCity | null;
  selectedProvMapName: string;
  onSelectCity: (id: string) => void;
}

const ChinaCitiesMap = React.memo(function ChinaCitiesMap({
  cities,
  selectedCity,
  selectedProvMapName,
  onSelectCity,
}: ChinaCitiesMapProps) {
  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="learn-china-svg"
      role="img"
      aria-label="Interactive map of China's 100 biggest cities"
    >
      {PROVINCE_PATHS.map((feat) => {
        const isSelProv = Boolean(selectedProvMapName && feat.name === selectedProvMapName);
        return (
          <path
            key={feat.name}
            d={feat.d}
            className={`learn-prov-path is-city-bg${isSelProv ? " is-city-prov" : ""}`}
          />
        );
      })}

      {cities.map((c) => {
        if (selectedCity && c.id === selectedCity.id) return null;
        const [cx, cy] = projectLatLng(c.lat, c.lng);
        return (
          <circle
            key={c.id}
            cx={cx}
            cy={cy}
            r={4.8}
            className="learn-city-dot"
            tabIndex={0}
            role="button"
            aria-label={`${c.en} (${c.zh}), ${c.province}`}
            onClick={() => onSelectCity(c.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectCity(c.id);
              }
            }}
          >
            <title>
              {c.en} · {c.zh} ({c.province})
            </title>
          </circle>
        );
      })}

      {selectedCity &&
        (() => {
          const [cx, cy] = projectLatLng(selectedCity.lat, selectedCity.lng);
          return (
            <g pointerEvents="none">
              <circle cx={cx} cy={cy} r={16} className="learn-sel-halo" />
              <circle cx={cx} cy={cy} r={7} className="learn-sel-dot" />
              <text
                x={cx}
                y={cy - 14}
                textAnchor="middle"
                className="learn-city-pin-label"
              >
                {selectedCity.en}
              </text>
            </g>
          );
        })()}
    </svg>
  );
});

const MiniChinaMap = React.memo(function MiniChinaMap({
  highlightMapName,
  pinLatLng,
  pinLabel,
}: {
  highlightMapName: string;
  pinLatLng?: [number, number] | null;
  pinLabel?: string;
}) {
  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="learn-mini-svg"
      role="img"
      aria-label={pinLabel ? `Location of ${pinLabel} in China` : "Location in China"}
    >
      {PROVINCE_PATHS.map((feat) => {
        const isTarget = Boolean(highlightMapName && feat.name === highlightMapName);
        return (
          <path
            key={feat.name}
            d={feat.d}
            className={`learn-mini-path${isTarget ? " is-target" : ""}`}
          />
        );
      })}
      {pinLatLng &&
        (() => {
          const [cx, cy] = projectLatLng(pinLatLng[0], pinLatLng[1]);
          return (
            <g pointerEvents="none">
              <circle cx={cx} cy={cy} r={18} className="learn-sel-halo" />
              <circle cx={cx} cy={cy} r={7.5} className="learn-sel-dot" />
            </g>
          );
        })()}
    </svg>
  );
});

interface LearnAiChatBoxProps {
  topicLabel: string;
  contextPrefix: string;
  defaultPrompt: string;
  onSend: (fullPrompt: string) => void;
}

function LearnAiChatBox({
  topicLabel,
  contextPrefix,
  defaultPrompt,
  onSend,
}: LearnAiChatBoxProps) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    setDraft("");
  }, [topicLabel]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    const message = trimmed
      ? `${contextPrefix}\n\n${trimmed}`
      : defaultPrompt;
    onSend(message);
    setDraft("");
  };

  return (
    <form className="learn-ai-box" onSubmit={handleSubmit}>
      <div className="learn-ai-box-row">
        <MessageCircle size={15} className="learn-ai-box-icon" />
        <input
          type="text"
          className="learn-ai-box-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !draft.trim()) {
              e.preventDefault();
              setDraft(defaultPrompt);
            }
          }}
          placeholder={`Ask about ${topicLabel}… (Tab for starter)`}
          aria-label={`Ask AI about ${topicLabel}`}
        />
        <button
          type="submit"
          className="learn-ai-box-send pressable"
          title={
            draft.trim()
              ? "Send your question to Conversation Mode"
              : "Start with the pre-made prompt in Conversation Mode"
          }
          aria-label="Send to Conversation Mode"
        >
          <Send size={13} />
        </button>
      </div>
      {!draft.trim() && (
        <div className="learn-ai-box-hint">
          <button
            type="button"
            className="learn-ai-starter-chip pressable"
            onClick={() => onSend(defaultPrompt)}
          >
            <span className="learn-ai-tab-key">Tab</span>
            <span className="learn-ai-starter-text">{defaultPrompt}</span>
          </button>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Main Workspace Component
// ---------------------------------------------------------------------------

export function LearnWorkspace({
  onTalkWithAi,
  onQueueAnkiCard,
  queuedAnkiWords,
}: LearnWorkspaceProps) {
  const [view, setView] = useState<LearnView>({ kind: "catalogue" });
  const [provinces, setProvinces] = useState<LearnProvince[]>([]);
  const [cities, setCities] = useState<LearnCity[]>([]);
  const [history, setHistory] = useState<LearnHistoryEvent[]>([]);
  const [chengyu, setChengyu] = useState<LearnChengyu[]>([]);
  const [holidays, setHolidays] = useState<LearnHoliday[]>([]);
  const [menus, setMenus] = useState<LearnMenu[]>([]);
  const [subwayLines, setSubwayLines] = useState<LearnSubwayLine[]>([]);
  const [selectedSubwayLineId, setSelectedSubwayLineId] = useState<string | null>(null);
  const [selectedStationZh, setSelectedStationZh] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // Provinces filter & selection
  const [selectedProvId, setSelectedProvId] = useState<string>("p_bj");
  const [provRegionFilter, setProvRegionFilter] = useState<string>("All");
  const [provSearch, setProvSearch] = useState("");

  // Cities filter & selection
  const [selectedCityId, setSelectedCityId] = useState<string>("c_cd");
  const [cityRegionFilter, setCityRegionFilter] = useState<string>("All");
  const [citySearch, setCitySearch] = useState("");

  // Chengyu filter & selection
  const [selectedChengyuId, setSelectedChengyuId] = useState<string>("cy_mahu");
  const [chengyuTheme, setChengyuTheme] = useState<string>("All");
  const [chengyuSearch, setChengyuSearch] = useState("");

  // Holidays filter & selection
  const [selectedHolidayId, setSelectedHolidayId] = useState<string>("hol_spring");
  const [holidayFilter, setHolidayFilter] = useState<string>("All");
  const [calendarYear, setCalendarYear] = useState<"2026" | "2027">("2026");

  // Menus selection & English visibility
  const [selectedMenuId, setSelectedMenuId] = useState<string>("menu_sichuan");
  const [hideMenuEnglish, setHideMenuEnglish] = useState<boolean>(false);

  // Mandarin TTS audio playback for Chengyu / Holidays / Menus
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const [loadingAudioKey, setLoadingAudioKey] = useState<string | null>(null);
  const learnAudioRef = useRef<HTMLAudioElement | null>(null);

  // Toast when queuing a hovered Chinese word into Anki Card Creator
  const [queuedToast, setQueuedToast] = useState<string | null>(null);
  const queuedToastTimerRef = useRef<number | null>(null);

  // History Timeline state
  const [groupMode, setGroupMode] = useState<"era" | "dynasty">("era");
  const [timelineZoomed, setTimelineZoomed] = useState<boolean>(false);
  const [groupFilter, setGroupFilter] = useState<string>("All");
  const [selectedEventId, setSelectedEventId] = useState<string>("h_qin");
  const timelineRailRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, moved: false });
  const [isDraggingTimeline, setIsDraggingTimeline] = useState(false);

  // Anki export state
  const [exportState, setExportState] = useState<"idle" | "exporting" | "done">("idle");
  const [exportError, setExportError] = useState("");
  const exportResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    Promise.all([
      fetchLearnProvinces(),
      fetchLearnCities(),
      fetchLearnHistory(),
      fetchLearnChengyu(),
      fetchLearnHolidays(),
      fetchLearnMenus(),
      fetchLearnSubway(),
    ])
      .then(([provs, cts, hist, cys, hols, mns, subways]) => {
        if (cancelled) return;
        setProvinces(provs);
        setCities(cts);
        setHistory(hist);
        setChengyu(cys);
        setHolidays(hols);
        setMenus(mns);
        setSubwayLines(subways);
        if (provs.length > 0 && !provs.some((p) => p.id === "p_bj")) {
          setSelectedProvId(provs[0].id);
        }
        if (cts.length > 0 && !cts.some((c) => c.id === "c_cd")) {
          setSelectedCityId(cts[0].id);
        }
        if (hist.length > 0 && !hist.some((h) => h.id === "h_qin")) {
          setSelectedEventId(hist[0].id);
        }
        if (cys.length > 0 && !cys.some((c) => c.id === "cy_mahu")) {
          setSelectedChengyuId(cys[0].id);
        }
        if (hols.length > 0 && !hols.some((h) => h.id === "hol_spring")) {
          setSelectedHolidayId(hols[0].id);
        }
        if (mns.length > 0 && !mns.some((m) => m.id === "menu_sichuan")) {
          setSelectedMenuId(mns[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Could not load learn content.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (exportResetTimerRef.current !== null) {
        window.clearTimeout(exportResetTimerRef.current);
      }
      if (queuedToastTimerRef.current !== null) {
        window.clearTimeout(queuedToastTimerRef.current);
      }
      if (learnAudioRef.current) {
        learnAudioRef.current.pause();
        learnAudioRef.current = null;
      }
    };
  }, []);

  const handleLearnSpeak = useCallback(
    async (key: string, zhText: string) => {
      const clean = (zhText || "").trim();
      if (!clean) return;
      if (learnAudioRef.current) {
        learnAudioRef.current.pause();
        learnAudioRef.current = null;
      }
      if (speakingKey === key) {
        setSpeakingKey(null);
        return;
      }
      setLoadingAudioKey(key);
      setSpeakingKey(null);
      try {
        const url = await fetchSpeakAudioUrl(clean);
        const audio = new Audio(url);
        learnAudioRef.current = audio;
        audio.onended = () => setSpeakingKey((c) => (c === key ? null : c));
        audio.onerror = () => setSpeakingKey((c) => (c === key ? null : c));
        setLoadingAudioKey((c) => (c === key ? null : c));
        setSpeakingKey(key);
        await audio.play();
      } catch {
        setLoadingAudioKey((c) => (c === key ? null : c));
        setSpeakingKey(null);
      }
    },
    [speakingKey]
  );

  const handleLearnQueueCard = useCallback(
    (origin: string) => (word: string, sentenceZh: string) => {
      if (!onQueueAnkiCard) return;
      onQueueAnkiCard(word, sentenceZh, origin);
      setQueuedToast(`Queued “${word}” for Anki Card Creator`);
      if (queuedToastTimerRef.current !== null) {
        window.clearTimeout(queuedToastTimerRef.current);
      }
      queuedToastTimerRef.current = window.setTimeout(() => {
        setQueuedToast(null);
        queuedToastTimerRef.current = null;
      }, 2000);
    },
    [onQueueAnkiCard]
  );

  // Scroll to top when switching between catalogue, category, or dedicated detail page
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
    setExportError("");
    setExportState("idle");
  }, [view.kind]);

  // Derived lookup maps
  const provinceByMapName = useMemo(() => {
    const map = new Map<string, LearnProvince>();
    for (const p of provinces) {
      if (p.map_name) map.set(p.map_name, p);
    }
    return map;
  }, [provinces]);

  const provinceById = useMemo(() => {
    const map = new Map<string, LearnProvince>();
    for (const p of provinces) map.set(p.id, p);
    return map;
  }, [provinces]);

  const cityById = useMemo(() => {
    const map = new Map<string, LearnCity>();
    for (const c of cities) map.set(c.id, c);
    return map;
  }, [cities]);

  const filteredProvinces = useMemo(() => {
    const q = provSearch.trim().toLowerCase();
    return provinces.filter((p) => {
      if (provRegionFilter !== "All" && p.region !== provRegionFilter) return false;
      if (!q) return true;
      return (
        p.en.toLowerCase().includes(q) ||
        p.zh.includes(q) ||
        p.pinyin.toLowerCase().includes(q) ||
        p.capital_en.toLowerCase().includes(q) ||
        p.capital_zh.includes(q) ||
        p.abbr.includes(q)
      );
    });
  }, [provinces, provRegionFilter, provSearch]);

  const filteredProvinceIds = useMemo(
    () => new Set(filteredProvinces.map((p) => p.id)),
    [filteredProvinces]
  );

  const selectedProvince = useMemo(
    () =>
      provinceById.get(selectedProvId) ||
      filteredProvinces[0] ||
      provinces[0] ||
      null,
    [provinceById, selectedProvId, filteredProvinces, provinces]
  );

  const filteredCities = useMemo(() => {
    const q = citySearch.trim().toLowerCase();
    return cities.filter((c) => {
      if (cityRegionFilter !== "All" && c.region !== cityRegionFilter) return false;
      if (!q) return true;
      return (
        c.en.toLowerCase().includes(q) ||
        c.zh.includes(q) ||
        c.pinyin.toLowerCase().includes(q) ||
        c.province.toLowerCase().includes(q) ||
        c.region.toLowerCase().includes(q)
      );
    });
  }, [cities, cityRegionFilter, citySearch]);

  const selectedCity = useMemo(
    () => cityById.get(selectedCityId) || filteredCities[0] || cities[0] || null,
    [cityById, selectedCityId, filteredCities, cities]
  );

  const majorHistoryCount = useMemo(
    () => history.filter((e) => e.level === "major").length,
    [history]
  );

  const visibleHistory = useMemo(() => {
    return history.filter((ev) => {
      if (!timelineZoomed && ev.level !== "major") return false;
      if (groupFilter !== "All") {
        const key = groupMode === "era" ? ev.era : ev.dynasty_group;
        if (key !== groupFilter) return false;
      }
      return true;
    });
  }, [history, timelineZoomed, groupMode, groupFilter]);

  const selectedEvent = useMemo(
    () =>
      visibleHistory.find((e) => e.id === selectedEventId) ||
      visibleHistory[0] ||
      null,
    [visibleHistory, selectedEventId]
  );

  // Smoothly scroll a timeline node to center
  const focusHistoryNode = useCallback((id: string) => {
    setSelectedEventId(id);
    const rail = timelineRailRef.current;
    const el = nodeRefs.current[id];
    if (rail && el) {
      const targetLeft =
        el.offsetLeft - rail.clientWidth / 2 + el.offsetWidth / 2;
      rail.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    }
  }, []);

  // Mouse wheel vertical -> smooth horizontal scroll on the timeline rail
  const handleTimelineWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const rail = timelineRailRef.current;
    if (!rail) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      rail.scrollLeft += e.deltaY * 1.1;
      e.preventDefault();
    }
  }, []);

  // Direct pointer drag-to-pan on the timeline rail
  const handleTimelinePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const rail = timelineRailRef.current;
      if (!rail || e.button !== 0) return;
      dragStateRef.current = {
        active: true,
        startX: e.clientX,
        startScrollLeft: rail.scrollLeft,
        moved: false,
      };
      setIsDraggingTimeline(false);
    },
    []
  );

  const handleTimelinePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      const rail = timelineRailRef.current;
      if (!drag.active || !rail) return;
      const dx = e.clientX - drag.startX;
      if (Math.abs(dx) > 5 && !drag.moved) {
        drag.moved = true;
        setIsDraggingTimeline(true);
      }
      if (drag.moved) {
        rail.scrollLeft = drag.startScrollLeft - dx;
      }
    },
    []
  );

  const handleTimelinePointerEnd = useCallback(() => {
    dragStateRef.current.active = false;
    window.setTimeout(() => {
      dragStateRef.current.moved = false;
      setIsDraggingTimeline(false);
    }, 0);
  }, []);

  // Step helpers
  const stepProvince = useCallback(
    (delta: number) => {
      const list = filteredProvinces.length > 0 ? filteredProvinces : provinces;
      if (list.length === 0) return;
      const idx = list.findIndex((p) => p.id === selectedProvince?.id);
      const next = list[(idx + delta + list.length) % list.length];
      setSelectedProvId(next.id);
    },
    [filteredProvinces, provinces, selectedProvince]
  );

  const stepCity = useCallback(
    (delta: number) => {
      const list = filteredCities.length > 0 ? filteredCities : cities;
      if (list.length === 0) return;
      const idx = list.findIndex((c) => c.id === selectedCity?.id);
      const next = list[(idx + delta + list.length) % list.length];
      setSelectedCityId(next.id);
    },
    [filteredCities, cities, selectedCity]
  );

  const stepHistory = useCallback(
    (delta: number) => {
      if (visibleHistory.length === 0) return;
      const idx = visibleHistory.findIndex((e) => e.id === selectedEvent?.id);
      const nextIdx = Math.max(0, Math.min(visibleHistory.length - 1, idx + delta));
      focusHistoryNode(visibleHistory[nextIdx].id);
    },
    [visibleHistory, selectedEvent, focusHistoryNode]
  );

  // Keyboard arrow stepping
  useEffect(() => {
    if (
      view.kind !== "provinces" &&
      view.kind !== "cities" &&
      view.kind !== "history"
    ) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (view.kind === "provinces") stepProvince(-1);
        else if (view.kind === "cities") stepCity(-1);
        else stepHistory(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (view.kind === "provinces") stepProvince(1);
        else if (view.kind === "cities") stepCity(1);
        else stepHistory(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view.kind, stepProvince, stepCity, stepHistory]);

  // Talk with AI prompt builders (pre-made starter + context prefix for custom questions)
  const getProvinceAiConfig = useCallback((prov: LearnProvince) => ({
    topicLabel: prov.en,
    contextPrefix: `[Topic: ${prov.en} (${prov.zh}, ${prov.pinyin}), ${prov.admin_type} in ${prov.region}, capital ${prov.capital_en} (${prov.capital_zh})]`,
    defaultPrompt: `Tell me what makes ${prov.en} (${prov.zh}) unique — culture, food, geography, or everyday life — and let's practice talking about it in Chinese!`,
  }), []);

  const getCityAiConfig = useCallback((city: LearnCity) => ({
    topicLabel: city.en,
    contextPrefix: `[Topic: ${city.en} (${city.zh}, ${city.pinyin}), major city in ${city.province}, ${city.region}]`,
    defaultPrompt: `What is ${city.en} (${city.zh}) best known for, what's the vibe like there, and can we practice useful Chinese sentences about it?`,
  }), []);

  const getEventAiConfig = useCallback((ev: LearnHistoryEvent) => ({
    topicLabel: ev.title,
    contextPrefix: `[Topic: Chinese History — "${ev.title}" (${ev.zh}, ${ev.pinyin}), ${ev.year_label}, ${ev.dynasty}]`,
    defaultPrompt: `Explain why "${ev.title}" (${ev.zh}) mattered in Chinese history and teach me a couple of useful Chinese words or phrases related to it!`,
  }), []);

  // Export handler
  const handleExport = async (cat: LearnCategory, itemIds?: string[]) => {
    if (exportState === "exporting") return;
    setExportError("");
    setExportState("exporting");
    try {
      const blob = await exportLearnApkg(
        cat,
        itemIds && itemIds.length > 0 ? itemIds : undefined
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kuai_learn_${cat}.apkg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportState("done");
      if (exportResetTimerRef.current !== null) {
        window.clearTimeout(exportResetTimerRef.current);
      }
      exportResetTimerRef.current = window.setTimeout(() => {
        setExportState("idle");
      }, 2200);
    } catch (err) {
      setExportState("idle");
      setExportError(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const renderExportButton = (
    cat: LearnCategory,
    isFilteredFlag: boolean,
    filteredIds: string[]
  ) => (
    <button
      type="button"
      className={`learn-export-btn pressable${exportState === "done" ? " is-done" : ""}`}
      onClick={() => void handleExport(cat, isFilteredFlag ? filteredIds : undefined)}
      disabled={exportState === "exporting" || (isFilteredFlag && filteredIds.length === 0)}
    >
      {exportState === "exporting" ? (
        <>
          <Loader2 size={15} className="spin" />
          <span>Packaging…</span>
        </>
      ) : exportState === "done" ? (
        <>
          <Check size={15} strokeWidth={2.4} />
          <span>Exported .apkg</span>
        </>
      ) : (
        <>
          <Download size={15} strokeWidth={2.1} />
          <span>
            Export {isFilteredFlag ? `${filteredIds.length} Filtered` : "Anki Deck"} (.apkg)
          </span>
        </>
      )}
    </button>
  );

  const selectedProvIdx = filteredProvinces.findIndex(
    (p) => p.id === selectedProvince?.id
  );
  const selectedCityIdx = filteredCities.findIndex((c) => c.id === selectedCity?.id);
  const selectedHistIdx = visibleHistory.findIndex((e) => e.id === selectedEvent?.id);
  const activeProvMapName = selectedCity
    ? provinceById.get(selectedCity.province_id)?.map_name || ""
    : "";

  const isProvFiltered =
    provRegionFilter !== "All" || provSearch.trim().length > 0;
  const isCityFiltered =
    cityRegionFilter !== "All" || citySearch.trim().length > 0;
  const isHistFiltered = groupFilter !== "All" || timelineZoomed;

  const totalMenuDishes = useMemo(
    () =>
      menus.reduce(
        (sum, m) =>
          sum + m.sections.reduce((s2, sec) => s2 + sec.dishes.length, 0),
        0
      ),
    [menus]
  );

  const chengyuThemes = useMemo(() => {
    const s = new Set<string>();
    for (const c of chengyu) if (c.theme) s.add(c.theme);
    return ["All", ...Array.from(s)];
  }, [chengyu]);

  const filteredChengyu = useMemo(() => {
    const q = chengyuSearch.trim().toLowerCase();
    return chengyu.filter((c) => {
      if (chengyuTheme !== "All" && c.theme !== chengyuTheme) return false;
      if (!q) return true;
      return (
        c.zh.includes(q) ||
        c.pinyin.toLowerCase().includes(q) ||
        c.meaning.toLowerCase().includes(q) ||
        c.literal.toLowerCase().includes(q)
      );
    });
  }, [chengyu, chengyuTheme, chengyuSearch]);

  const selectedChengyu = useMemo(
    () =>
      chengyu.find((c) => c.id === selectedChengyuId) ||
      filteredChengyu[0] ||
      chengyu[0] ||
      null,
    [chengyu, filteredChengyu, selectedChengyuId]
  );

  const filteredHolidays = useMemo(() => {
    if (holidayFilter === "All") return holidays;
    if (holidayFilter === "Public Days Off") {
      return holidays.filter((h) => h.public_holiday);
    }
    if (holidayFilter === "Traditional" || holidayFilter === "Public & Modern") {
      return holidays.filter((h) => h.kind === holidayFilter);
    }
    return holidays.filter((h) => h.season === holidayFilter);
  }, [holidays, holidayFilter]);

  const filteredHolidayIds = useMemo(
    () => new Set(filteredHolidays.map((h) => h.id)),
    [filteredHolidays]
  );

  const calendarMonths = useMemo(() => {
    const yearNum = Number(calendarYear);
    const MONTH_META = [
      { num: 1, name: "January", zh: "一月" },
      { num: 2, name: "February", zh: "二月" },
      { num: 3, name: "March", zh: "三月" },
      { num: 4, name: "April", zh: "四月" },
      { num: 5, name: "May", zh: "五月" },
      { num: 6, name: "June", zh: "六月" },
      { num: 7, name: "July", zh: "七月" },
      { num: 8, name: "August", zh: "八月" },
      { num: 9, name: "September", zh: "九月" },
      { num: 10, name: "October", zh: "十月" },
      { num: 11, name: "November", zh: "十一月" },
      { num: 12, name: "December", zh: "十二月" },
    ];

    // Map "month-day" -> primary holiday & span holiday
    const primaryByKey = new Map<string, LearnHoliday>();
    const spanByKey = new Map<string, LearnHoliday>();
    const byMonth = new Map<number, Array<{ holiday: LearnHoliday; day: number; span: number }>>();

    for (const h of holidays) {
      const info = h.dates_by_year?.[calendarYear];
      if (!info) continue;
      const list = byMonth.get(info.month) || [];
      list.push({ holiday: h, day: info.day, span: info.span || 1 });
      byMonth.set(info.month, list);

      const startKey = `${info.month}-${info.day}`;
      if (!primaryByKey.has(startKey)) {
        primaryByKey.set(startKey, h);
      }
      if ((info.span || 1) > 1) {
        const baseDate = new Date(yearNum, info.month - 1, info.day);
        for (let offset = 0; offset < info.span; offset++) {
          const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offset);
          if (d.getFullYear() === yearNum) {
            const k = `${d.getMonth() + 1}-${d.getDate()}`;
            if (!spanByKey.has(k)) spanByKey.set(k, h);
          }
        }
      }
    }

    return MONTH_META.map((m) => {
      const firstWeekday = (new Date(yearNum, m.num - 1, 1).getDay() + 6) % 7; // Mon=0..Sun=6
      const daysInMonth = new Date(yearNum, m.num, 0).getDate();
      const cells: Array<{
        day: number | null;
        primary?: LearnHoliday;
        span?: LearnHoliday;
      }> = [];
      for (let i = 0; i < firstWeekday; i++) {
        cells.push({ day: null });
      }
      for (let day = 1; day <= daysInMonth; day++) {
        const k = `${m.num}-${day}`;
        cells.push({
          day,
          primary: primaryByKey.get(k),
          span: spanByKey.get(k),
        });
      }
      const items = (byMonth.get(m.num) || []).sort((a, b) => a.day - b.day);
      return { ...m, cells, items };
    });
  }, [holidays, calendarYear]);

  const selectedHoliday = useMemo(
    () =>
      filteredHolidays.find((h) => h.id === selectedHolidayId) ||
      filteredHolidays[0] ||
      holidays[0] ||
      null,
    [filteredHolidays, holidays, selectedHolidayId]
  );

  const selectedMenu = useMemo(
    () => menus.find((m) => m.id === selectedMenuId) || menus[0] || null,
    [menus, selectedMenuId]
  );

  const renderQueuedToast = () => (
    <AnimatePresence>
      {queuedToast && (
        <motion.div
          className="conv-anki-toast"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ type: "spring", bounce: 0, duration: 0.24 }}
          role="status"
        >
          <Check size={14} strokeWidth={2.6} />
          <span>{queuedToast}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (loading) {
    return (
      <div className="learn-shell">
        <div className="learn-loading-card">
          <Loader2 size={20} className="spin" />
          <span>Loading learning catalogue…</span>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="learn-shell">
        <div className="grammar-error-box" role="alert">
          {loadError}
        </div>
      </div>
    );
  }

  // ==================== 1. CATALOGUE LANDING PAGE ====================
  if (view.kind === "catalogue") {
    return (
      <div className="learn-shell">
        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">Learn China</h1>
            <p className="learn-subtitle">
              Choose a topic from the catalogue to explore interactively, dive into full guides, chat about it with AI, or export clean Anki decks.
            </p>
          </div>
        </header>

        <section className="learn-catalogue-grid" aria-label="Learning catalogue">
          {/* Provinces Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "provinces" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-blue">
                <MapIcon size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{provinces.length} divisions</span>
            </div>
            <h2 className="learn-cat-card-title">Provinces of China</h2>
            <p className="learn-cat-card-desc">
              Interactive map of all 34 provincial divisions across China&apos;s 7 official geographic regions, with capitals, landmarks, cuisine, and full guides.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">Map · Guides · Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>

          {/* 100 Cities Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "cities" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-emerald">
                <Building2 size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{cities.length} cities</span>
            </div>
            <h2 className="learn-cat-card-title">100 Biggest Cities</h2>
            <p className="learn-cat-card-desc">
              Pinpoint China&apos;s largest cultural and economic hubs on the map, filter by official region, read full city profiles, and export pin flashcards.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">Pin Map · Directory · Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>

          {/* Beijing Subway Lines Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "subway" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-cyan">
                <TrainFront size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{subwayLines.length} lines</span>
            </div>
            <h2 className="learn-cat-card-title">Beijing Subway Lines</h2>
            <p className="learn-cat-card-desc">
              Interactive Beijing metro map — tap any line to inspect its start &amp; end stations, ordered stops, and transfer intersections.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">Map · Stops · Practice · Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>

          {/* Chinese History Timeline Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "history" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-amber">
                <Clock size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{history.length} milestones</span>
            </div>
            <h2 className="learn-cat-card-title">Chinese History Timeline</h2>
            <p className="learn-cat-card-desc">
              Travel through 4,000+ years of civilization. Toggle between Eras and Dynasties, zoom in for deeper milestones, and chat with AI about any event.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">Zoomable · Eras &amp; Dynasties · Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>

          {/* Everyday Chengyu Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "chengyu" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-purple">
                <BookOpen size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{chengyu.length} idioms</span>
            </div>
            <h2 className="learn-cat-card-title">Everyday Chengyu</h2>
            <p className="learn-cat-card-desc">
              Master high-frequency 4-character idioms with character-by-character breakdowns, origins, hoverable examples, and Mandarin audio.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">4-Char Breakdown · Audio · Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>

          {/* Chinese Holidays & Festivals Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "holidays" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-rose">
                <Calendar size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{holidays.length} holidays</span>
            </div>
            <h2 className="learn-cat-card-title">Chinese Holidays &amp; Festivals</h2>
            <p className="learn-cat-card-desc">
              Every traditional lunar festival and official public holiday across the year — dates, days off, festive foods, and what greetings to say.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">Year Calendar · Foods · Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>

          {/* Chinese Restaurant Menus Catalogue Card */}
          <button
            type="button"
            className="learn-cat-card pressable"
            onClick={() => setView({ kind: "menus" })}
          >
            <div className="learn-cat-card-top">
              <span className="learn-cat-card-icon is-orange">
                <Utensils size={22} strokeWidth={1.9} />
              </span>
              <span className="learn-cat-card-count">{totalMenuDishes} dishes</span>
            </div>
            <h2 className="learn-cat-card-title">Chinese Restaurant Menus</h2>
            <p className="learn-cat-card-desc">
              Browse authentic regional restaurant menus with hoverable characters, Hide-English reading practice, audio pronunciation, and ordering phrases.
            </p>
            <div className="learn-cat-card-foot">
              <span className="learn-cat-meta-tag">{menus.length} Cuisines · Hover-to-Anki</span>
              <span className="learn-cat-go">
                Explore <ArrowRight size={14} />
              </span>
            </div>
          </button>
        </section>

        <div className="learn-more-coming" role="status" aria-label="More topics coming soon">
          <span className="learn-more-coming-dot" aria-hidden="true" />
          <div className="learn-more-coming-copy">
            <strong>More coming soon</strong>
            <span>New interactive guides &amp; Anki decks are on the way.</span>
          </div>
        </div>
      </div>
    );
  }

  // ==================== 2. DEDICATED PROVINCE DETAIL PAGE ====================
  if (view.kind === "province_detail") {
    const prov = provinceById.get(view.provinceId) || selectedProvince;
    if (!prov) {
      setView({ kind: "provinces" });
      return null;
    }
    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => {
              setSelectedProvId(prov.id);
              setView({ kind: "provinces" });
            }}
          >
            <ArrowLeft size={15} />
            <span>Back to Provinces</span>
          </button>
          <div className="learn-subpage-actions" />
        </div>

        <motion.article
          className="learn-detail-page"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        >
          <div className="learn-page-hero">
            <div className="learn-page-hero-copy">
              <div className="learn-page-meta-row">
                <span>{prov.admin_type}</span>
                <span className="learn-dot-sep">·</span>
                <span>
                  {prov.region} ({prov.region_zh})
                </span>
                <span className="learn-dot-sep">·</span>
                <span>Abbreviation: {prov.abbr}</span>
              </div>
              <div className="learn-page-zh">{prov.zh}</div>
              <div className="learn-page-py">{prov.pinyin}</div>
              <h1 className="learn-page-title">{prov.en}</h1>
              <p className="learn-page-overview">{prov.overview}</p>
            </div>
            <div className="learn-page-minimap-wrap">
              <MiniChinaMap
                highlightMapName={prov.map_name}
                pinLatLng={[prov.lat, prov.lng]}
                pinLabel={prov.en}
              />
            </div>
          </div>

          <div className="learn-page-grid">
            <div className="learn-info-card">
              <span className="learn-meta-kicker">
                <Landmark size={12} />{" "}
                {prov.admin_type === "Province" || prov.admin_type === "Autonomous Region"
                  ? "Capital City"
                  : "Administrative Center"}
              </span>
              <div className="learn-info-big">{prov.capital_en}</div>
              <div className="learn-info-sub">
                {prov.capital_zh} · {prov.capital_pinyin}
              </div>
            </div>

            <div className="learn-info-card">
              <span className="learn-meta-kicker">
                <Compass size={12} /> Coordinates &amp; Region
              </span>
              <div className="learn-info-big">{prov.region}</div>
              <div className="learn-info-sub">
                {prov.region_zh} · {prov.lat.toFixed(2)}°N, {prov.lng.toFixed(2)}°E
              </div>
            </div>
          </div>

          <div className="learn-info-card">
            <span className="learn-meta-kicker">Key Facts &amp; Culture</span>
            <ul className="learn-highlights-list">
              {prov.highlights.map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          </div>

          <div className="learn-page-grid">
            {prov.landmarks.length > 0 && (
              <div className="learn-info-card">
                <span className="learn-meta-kicker">
                  <MapPin size={12} /> Notable Landmarks
                </span>
                <div className="learn-pill-wrap">
                  {prov.landmarks.map((lm) => (
                    <span key={lm} className="learn-info-pill">
                      {lm}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {prov.cuisine.length > 0 && (
              <div className="learn-info-card">
                <span className="learn-meta-kicker">
                  <Utensils size={12} /> Local Cuisine &amp; Specialties
                </span>
                <div className="learn-pill-wrap">
                  {prov.cuisine.map((dish) => (
                    <span key={dish} className="learn-info-pill">
                      {dish}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {prov.major_cities.length > 0 && (
            <div className="learn-info-card">
              <span className="learn-meta-kicker">
                <Building2 size={12} /> Major Cities in {prov.en}
              </span>
              <div className="learn-related-grid">
                {prov.major_cities.map((mc) => (
                  <button
                    key={mc.id}
                    type="button"
                    className="learn-related-card pressable"
                    onClick={() => {
                      setSelectedCityId(mc.id);
                      setView({ kind: "city_detail", cityId: mc.id });
                    }}
                  >
                    <div className="learn-related-top">
                      <strong>{mc.zh}</strong>
                      <span>{mc.en}</span>
                    </div>
                    <p>{mc.fact}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {onTalkWithAi && (
            <div className="learn-page-bottom-cta">
              <LearnAiChatBox
                {...getProvinceAiConfig(prov)}
                onSend={onTalkWithAi}
              />
            </div>
          )}
        </motion.article>
      </div>
    );
  }

  // ==================== 3. DEDICATED CITY DETAIL PAGE ====================
  if (view.kind === "city_detail") {
    const city = cityById.get(view.cityId) || selectedCity;
    if (!city) {
      setView({ kind: "cities" });
      return null;
    }
    const parentProv = provinceById.get(city.province_id) || null;
    const siblingCities = cities
      .filter((c) => c.province_id === city.province_id && c.id !== city.id)
      .slice(0, 6);

    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => {
              setSelectedCityId(city.id);
              setView({ kind: "cities" });
            }}
          >
            <ArrowLeft size={15} />
            <span>Back to 100 Cities</span>
          </button>
          <div className="learn-subpage-actions" />
        </div>

        <motion.article
          className="learn-detail-page"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        >
          <div className="learn-page-hero">
            <div className="learn-page-hero-copy">
              <div className="learn-page-meta-row">
                <span>
                  {city.province}
                  {city.province_zh ? ` (${city.province_zh})` : ""}
                </span>
                <span className="learn-dot-sep">·</span>
                <span>
                  {city.region} ({city.region_zh})
                </span>
                {city.capital_of_province && (
                  <>
                    <span className="learn-dot-sep">·</span>
                    <span>Provincial Capital</span>
                  </>
                )}
              </div>
              <div className="learn-page-zh">{city.zh}</div>
              <div className="learn-page-py">{city.pinyin}</div>
              <h1 className="learn-page-title">{city.en}</h1>
              <p className="learn-page-overview">{city.fact}</p>
            </div>
            <div className="learn-page-minimap-wrap">
              <MiniChinaMap
                highlightMapName={parentProv?.map_name || ""}
                pinLatLng={[city.lat, city.lng]}
                pinLabel={city.en}
              />
            </div>
          </div>

          <div className="learn-page-grid">
            <button
              type="button"
              className="learn-info-card learn-info-link pressable"
              disabled={!parentProv}
              onClick={() => {
                if (parentProv) {
                  setSelectedProvId(parentProv.id);
                  setView({ kind: "province_detail", provinceId: parentProv.id });
                }
              }}
            >
              <span className="learn-meta-kicker">
                <MapIcon size={12} /> Province / Region
              </span>
              <div className="learn-info-big">{city.province}</div>
              <div className="learn-info-sub">
                {city.province_zh ? `${city.province_zh} · ` : ""}
                Open full province guide →
              </div>
            </button>

            <div className="learn-info-card">
              <span className="learn-meta-kicker">
                <Compass size={12} /> Coordinates &amp; Region
              </span>
              <div className="learn-info-big">{city.region}</div>
              <div className="learn-info-sub">
                {city.region_zh} · {city.lat.toFixed(2)}°N, {city.lng.toFixed(2)}°E
              </div>
            </div>
          </div>

          {parentProv && parentProv.cuisine.length > 0 && (
            <div className="learn-info-card">
              <span className="learn-meta-kicker">
                <Utensils size={12} /> Regional Cuisine ({parentProv.en})
              </span>
              <div className="learn-pill-wrap">
                {parentProv.cuisine.map((dish) => (
                  <span key={dish} className="learn-info-pill">
                    {dish}
                  </span>
                ))}
              </div>
            </div>
          )}

          {siblingCities.length > 0 && (
            <div className="learn-info-card">
              <span className="learn-meta-kicker">
                <Building2 size={12} /> Other Major Cities in {city.province}
              </span>
              <div className="learn-related-grid">
                {siblingCities.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className="learn-related-card pressable"
                    onClick={() => {
                      setSelectedCityId(sc.id);
                      setView({ kind: "city_detail", cityId: sc.id });
                    }}
                  >
                    <div className="learn-related-top">
                      <strong>{sc.zh}</strong>
                      <span>{sc.en}</span>
                    </div>
                    <p>{sc.fact}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {onTalkWithAi && (
            <div className="learn-page-bottom-cta">
              <LearnAiChatBox
                {...getCityAiConfig(city)}
                onSend={onTalkWithAi}
              />
            </div>
          )}
        </motion.article>
      </div>
    );
  }

  // ==================== 4. SELF-GRADED 2x PRACTICE MODE ====================
  if (view.kind === "practice") {
    const regionLabel =
      view.category === "provinces" && provRegionFilter !== "All"
        ? provRegionFilter
        : view.category === "cities" && cityRegionFilter !== "All"
        ? cityRegionFilter
        : undefined;
    return (
      <LearnPracticeView
        category={view.category}
        provinces={isProvFiltered ? filteredProvinces : provinces}
        cities={isCityFiltered ? filteredCities : cities}
        subwayLines={subwayLines}
        regionFilterLabel={regionLabel}
        onBack={() => setView({ kind: view.category })}
      />
    );
  }

  // ==================== 4B. BEIJING SUBWAY LINES MAP VIEW ====================
  if (view.kind === "subway") {
    const onQueueSubway = onQueueAnkiCard
      ? handleLearnQueueCard("Beijing Subway")
      : undefined;
    const selectedSubwayLine =
      subwayLines.find((l) => l.id === selectedSubwayLineId) || null;

    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => setView({ kind: "catalogue" })}
          >
            <ArrowLeft size={15} />
            <span>Learn China</span>
          </button>
          <div className="learn-subpage-actions">
            <button
              type="button"
              className="learn-practice-btn pressable"
              onClick={() => setView({ kind: "practice", category: "subway" })}
            >
              <GraduationCap size={15} />
              <span>Practice</span>
            </button>
            {renderExportButton(
              "subway",
              false,
              subwayLines.map((l) => l.id)
            )}
          </div>
        </div>

        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">Beijing Subway Lines</h1>
            <p className="learn-subtitle">
              Tap any train line on the map to highlight it and inspect its endpoints, all stops in order, and transfer intersections.
            </p>
          </div>
        </header>

        {exportError && (
          <div className="grammar-error-box" role="alert">
            {exportError}
          </div>
        )}

        <div
          className={`learn-subway-layout${selectedSubwayLine ? " has-selection" : ""}`}
        >
          <div className="learn-subway-map-card">
            <LearnSubwayMap
              selectedLineId={selectedSubwayLine?.id || null}
              interactive={true}
              dimUnselected={Boolean(selectedSubwayLine)}
              showLineLabels={true}
              heightMode="large"
              onSelectLine={(lineId) => {
                setSelectedSubwayLineId(lineId);
                setSelectedStationZh(null);
              }}
            />
            <div className="learn-map-footer">
              <span className="learn-map-caption">
                {selectedSubwayLine
                  ? `${selectedSubwayLine.name} (${selectedSubwayLine.zh}) highlighted · Scroll or use +/− to zoom`
                  : "Tap any subway line on the map to inspect its route, stops & transfers"}
              </span>
            </div>
          </div>

          {selectedSubwayLine && (
            <aside
              className="learn-detail-card learn-subway-inspector"
              style={{ ["--line-color" as string]: selectedSubwayLine.color }}
            >
              <div className="learn-subway-ins-head">
                <div className="learn-subway-line-badge-row">
                  <span
                    className="learn-subway-color-pill"
                    style={{ background: selectedSubwayLine.color }}
                  >
                    {selectedSubwayLine.zh}
                  </span>
                  {selectedSubwayLine.is_loop && (
                    <span className="learn-badge-soft">Loop Line</span>
                  )}
                </div>
                <button
                  type="button"
                  className="learn-step-btn pressable"
                  onClick={() => {
                    setSelectedSubwayLineId(null);
                    setSelectedStationZh(null);
                  }}
                  title="Close line panel"
                  aria-label="Close line panel"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="learn-detail-title-group">
                <h2 className="learn-detail-en">{selectedSubwayLine.name}</h2>
                <p className="learn-subway-fact">{selectedSubwayLine.fact}</p>
              </div>

              {/* Start & End Station */}
              <div className="learn-subway-endpoints">
                <div className="learn-subway-ep">
                  <span className="learn-meta-kicker">
                    {selectedSubwayLine.is_loop ? "Loop Hub" : "Starting Station"}
                  </span>
                  <strong>{selectedSubwayLine.start_station.zh}</strong>
                  <span>
                    {selectedSubwayLine.start_station.pinyin} ·{" "}
                    {selectedSubwayLine.start_station.en}
                  </span>
                </div>
                <span className="learn-subway-ep-arrow">
                  {selectedSubwayLine.is_loop ? "↻" : "→"}
                </span>
                <div className="learn-subway-ep">
                  <span className="learn-meta-kicker">
                    {selectedSubwayLine.is_loop ? "Route Type" : "End Station"}
                  </span>
                  <strong>
                    {selectedSubwayLine.is_loop
                      ? "Circular Route"
                      : selectedSubwayLine.end_station.zh}
                  </strong>
                  <span>
                    {selectedSubwayLine.is_loop
                      ? `${selectedSubwayLine.station_count} stops total`
                      : `${selectedSubwayLine.end_station.pinyin} · ${selectedSubwayLine.end_station.en}`}
                  </span>
                </div>
              </div>

              {/* All Stops in Order */}
              <div className="learn-subway-stops-wrap">
                <div className="learn-subway-stops-head">
                  <span className="learn-meta-kicker">
                    All Stops in Order ({selectedSubwayLine.station_count})
                  </span>
                  <span className="learn-subway-stops-hint">
                    Tap a stop to inspect intersections
                  </span>
                </div>

                <div className="learn-subway-stops-list">
                  {selectedSubwayLine.stations.map((st, idx) => {
                    const isOpen = selectedStationZh === st.zh;
                    const hasXfer = st.intersections.length > 0;
                    const isEnd =
                      idx === 0 || idx === selectedSubwayLine.stations.length - 1;
                    const audioKey = `sub:${selectedSubwayLine.id}:${st.zh}`;
                    return (
                      <div
                        key={`${selectedSubwayLine.id}-${st.zh}-${idx}`}
                        className={`learn-subway-stop-item${isOpen ? " is-open" : ""}`}
                      >
                        <button
                          type="button"
                          className="learn-subway-stop-row"
                          onClick={() =>
                            setSelectedStationZh((prev) =>
                              prev === st.zh ? null : st.zh
                            )
                          }
                          aria-expanded={isOpen}
                        >
                          <span className="learn-subway-stop-idx">{idx + 1}</span>
                          <span className="learn-subway-rail">
                            <span
                              className={`learn-subway-node${
                                hasXfer ? " is-xfer" : isEnd ? " is-end" : ""
                              }`}
                            />
                          </span>
                          <span className="learn-subway-stop-names">
                            <strong>{st.zh}</strong>
                            <span>{st.en}</span>
                          </span>
                          <span className="learn-subway-xfer-dots">
                            {st.intersections.map((x) => (
                              <span
                                key={x.line_id}
                                className="learn-subway-xfer-dot"
                                style={{ background: x.color }}
                                title={`Transfer to ${x.name} (${x.zh})`}
                              />
                            ))}
                          </span>
                        </button>

                        {isOpen && (
                          <div className="learn-subway-station-drawer">
                            <div className="learn-subway-drawer-top">
                              <div>
                                <div className="learn-subway-drawer-zh">
                                  <HoverChineseTokens
                                    tokens={st.zh_tokens}
                                    fallbackText={st.zh}
                                    sentenceZh={`请问${st.zh}站怎么走？`}
                                    queuedWords={queuedAnkiWords}
                                    onCreateCard={onQueueSubway}
                                  />
                                </div>
                                <span className="learn-subway-drawer-py">
                                  {st.pinyin} · {st.en}
                                </span>
                              </div>
                              <button
                                type="button"
                                className={`conv-part-speak-btn pressable${
                                  speakingKey === audioKey ? " is-speaking" : ""
                                }`}
                                onClick={() => void handleLearnSpeak(audioKey, st.zh)}
                                disabled={loadingAudioKey === audioKey}
                                title={`Hear ${st.zh}`}
                                aria-label={`Hear ${st.zh}`}
                              >
                                {loadingAudioKey === audioKey ? (
                                  <Loader2 size={12} className="spin" />
                                ) : (
                                  <Volume2 size={13} />
                                )}
                              </button>
                            </div>

                            {hasXfer ? (
                              <div className="learn-subway-xfer-section">
                                <span className="learn-meta-kicker">
                                  Intersects with
                                </span>
                                <div className="learn-subway-xfer-pills">
                                  {st.intersections.map((x) => (
                                    <button
                                      key={x.line_id}
                                      type="button"
                                      className="learn-subway-xfer-pill pressable"
                                      style={{ background: x.color }}
                                      onClick={() => {
                                        setSelectedSubwayLineId(x.line_id);
                                        setSelectedStationZh(st.zh);
                                      }}
                                      title={`Switch to ${x.name}`}
                                    >
                                      <strong>{x.zh}</strong>
                                      <span>{x.name}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <span className="learn-subway-no-xfer">
                                No intersecting lines at this stop
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {onTalkWithAi && (
                <LearnAiChatBox
                  topicLabel={selectedSubwayLine.name}
                  contextPrefix={`[Topic: Beijing Subway ${selectedSubwayLine.name} (${selectedSubwayLine.zh}), ${selectedSubwayLine.start_station.en} to ${selectedSubwayLine.end_station.en}]`}
                  defaultPrompt={`What are the coolest neighborhoods, sights, or food spots along Beijing Subway ${selectedSubwayLine.name} (${selectedSubwayLine.zh})?`}
                  onSend={onTalkWithAi}
                />
              )}
            </aside>
          )}
        </div>
        {renderQueuedToast()}
      </div>
    );
  }

  // ==================== 4C. PROVINCES MAP VIEW ====================
  if (view.kind === "provinces") {
    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => setView({ kind: "catalogue" })}
          >
            <ArrowLeft size={15} />
            <span>Learn China</span>
          </button>
          <div className="learn-subpage-actions">
            <button
              type="button"
              className="learn-practice-btn pressable"
              onClick={() => setView({ kind: "practice", category: "provinces" })}
            >
              <GraduationCap size={15} />
              <span>Practice</span>
            </button>
            {renderExportButton(
              "provinces",
              isProvFiltered,
              filteredProvinces.map((p) => p.id)
            )}
          </div>
        </div>

        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">Provinces of China</h1>
            <p className="learn-subtitle">
              Tap any of the 34 provincial divisions to view its capital, key facts, and full guide.
            </p>
          </div>
        </header>

        {exportError && (
          <div className="grammar-error-box" role="alert">
            {exportError}
          </div>
        )}

        <div className="learn-filter-strip">
          <div className="learn-search-wrap">
            <Search size={14} className="learn-search-icon" />
            <input
              type="text"
              className="learn-search-input"
              value={provSearch}
              onChange={(e) => setProvSearch(e.target.value)}
              placeholder="Search province, capital, or abbr (e.g. Sichuan, 成都, 川)…"
            />
          </div>
          <div className="learn-chip-row">
            {["All", ...OFFICIAL_REGIONS].map((reg) => (
              <button
                key={reg}
                type="button"
                className={`learn-chip pressable${provRegionFilter === reg ? " active" : ""}`}
                onClick={() => setProvRegionFilter(reg)}
              >
                {reg}
              </button>
            ))}
          </div>
        </div>

        <div className="learn-map-grid">
          <div className="learn-map-card">
            <ChinaProvincesMap
              provinceByMapName={provinceByMapName}
              filteredIds={filteredProvinceIds}
              selectedProvId={selectedProvince?.id || null}
              selectedLatLng={
                selectedProvince
                  ? [selectedProvince.lat, selectedProvince.lng]
                  : null
              }
              onSelectProvince={setSelectedProvId}
            />
            <div className="learn-map-footer">
              <span className="learn-map-caption">
                Tap any province to inspect · Arrow keys step through
              </span>
            </div>
          </div>

          {selectedProvince && (
            <aside className="learn-detail-card">
              <div className="learn-detail-head">
                <span className="learn-region-text">
                  {selectedProvince.region} ({selectedProvince.region_zh}) ·{" "}
                  {selectedProvince.admin_type}
                </span>
                <div className="learn-step-controls">
                  <span className="learn-step-count">
                    {selectedProvIdx >= 0 ? selectedProvIdx + 1 : 1}/
                    {filteredProvinces.length || provinces.length}
                  </span>
                  <button
                    type="button"
                    className="learn-step-btn pressable"
                    onClick={() => stepProvince(-1)}
                    aria-label="Previous province"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    className="learn-step-btn pressable"
                    onClick={() => stepProvince(1)}
                    aria-label="Next province"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>

              <div className="learn-detail-title-group">
                <div className="learn-detail-zh">{selectedProvince.zh}</div>
                <div className="learn-detail-py">{selectedProvince.pinyin}</div>
                <h2 className="learn-detail-en">{selectedProvince.en}</h2>
              </div>

              <div className="learn-kv-grid">
                <div className="learn-kv-item">
                  <span className="learn-meta-kicker">
                    {selectedProvince.admin_type === "Province" ||
                    selectedProvince.admin_type === "Autonomous Region"
                      ? "Capital"
                      : "Seat / City"}
                  </span>
                  <strong>{selectedProvince.capital_en}</strong>
                  <span>
                    {selectedProvince.capital_zh} · {selectedProvince.capital_pinyin}
                  </span>
                </div>
                <div className="learn-kv-item">
                  <span className="learn-meta-kicker">Abbreviation</span>
                  <strong>{selectedProvince.abbr}</strong>
                  <span>Single-character code</span>
                </div>
              </div>

              <div className="learn-detail-section">
                <span className="learn-meta-kicker">Key Facts</span>
                <ul className="learn-highlights-list">
                  {selectedProvince.highlights.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>

              <div className="learn-card-actions">
                <button
                  type="button"
                  className="learn-secondary-btn pressable"
                  onClick={() =>
                    setView({
                      kind: "province_detail",
                      provinceId: selectedProvince.id,
                    })
                  }
                >
                  <span>Learn More</span>
                  <ArrowRight size={14} />
                </button>
              </div>
              {onTalkWithAi && (
                <LearnAiChatBox
                  {...getProvinceAiConfig(selectedProvince)}
                  onSend={onTalkWithAi}
                />
              )}
            </aside>
          )}
        </div>
      </div>
    );
  }

  // ==================== 5. 100 BIGGEST CITIES MAP VIEW ====================
  if (view.kind === "cities") {
    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => setView({ kind: "catalogue" })}
          >
            <ArrowLeft size={15} />
            <span>Learn China</span>
          </button>
          <div className="learn-subpage-actions">
            <button
              type="button"
              className="learn-practice-btn pressable"
              onClick={() => setView({ kind: "practice", category: "cities" })}
            >
              <GraduationCap size={15} />
              <span>Practice</span>
            </button>
            {renderExportButton(
              "cities",
              isCityFiltered,
              filteredCities.map((c) => c.id)
            )}
          </div>
        </div>

        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">100 Biggest Cities</h1>
            <p className="learn-subtitle">
              Explore {cities.length} major cities across China&apos;s 7 official geographic regions.
            </p>
          </div>
        </header>

        {exportError && (
          <div className="grammar-error-box" role="alert">
            {exportError}
          </div>
        )}

        <div className="learn-filter-strip">
          <div className="learn-search-wrap">
            <Search size={14} className="learn-search-icon" />
            <input
              type="text"
              className="learn-search-input"
              value={citySearch}
              onChange={(e) => setCitySearch(e.target.value)}
              placeholder="Search city or province (e.g. Chengdu, 杭州, Guangdong)…"
            />
          </div>
          <div className="learn-chip-row">
            {["All", ...OFFICIAL_REGIONS].map((reg) => (
              <button
                key={reg}
                type="button"
                className={`learn-chip pressable${cityRegionFilter === reg ? " active" : ""}`}
                onClick={() => setCityRegionFilter(reg)}
              >
                {reg}
              </button>
            ))}
          </div>
        </div>

        <div className="learn-map-grid">
          <div className="learn-map-card">
            <ChinaCitiesMap
              cities={filteredCities}
              selectedCity={selectedCity}
              selectedProvMapName={activeProvMapName}
              onSelectCity={setSelectedCityId}
            />
            <div className="learn-map-footer">
              <span className="learn-map-caption">
                Showing {filteredCities.length} of {cities.length} cities · Click any dot to inspect
              </span>
            </div>
          </div>

          <div className="learn-city-side">
            {selectedCity && (
              <aside className="learn-detail-card">
                <div className="learn-detail-head">
                  <span className="learn-region-text">
                    {selectedCity.province} · {selectedCity.region} (
                    {selectedCity.region_zh})
                  </span>
                  <div className="learn-step-controls">
                    <span className="learn-step-count">
                      {selectedCityIdx >= 0 ? selectedCityIdx + 1 : 1}/
                      {filteredCities.length || cities.length}
                    </span>
                    <button
                      type="button"
                      className="learn-step-btn pressable"
                      onClick={() => stepCity(-1)}
                      aria-label="Previous city"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <button
                      type="button"
                      className="learn-step-btn pressable"
                      onClick={() => stepCity(1)}
                      aria-label="Next city"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>

                <div className="learn-detail-title-group">
                  <div className="learn-detail-zh">{selectedCity.zh}</div>
                  <div className="learn-detail-py">{selectedCity.pinyin}</div>
                  <h2 className="learn-detail-en">{selectedCity.en}</h2>
                </div>

                <p className="learn-city-fact">{selectedCity.fact}</p>

                <div className="learn-card-actions">
                  <button
                    type="button"
                    className="learn-secondary-btn pressable"
                    onClick={() =>
                      setView({ kind: "city_detail", cityId: selectedCity.id })
                    }
                  >
                    <span>Learn More</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
                {onTalkWithAi && (
                  <LearnAiChatBox
                    {...getCityAiConfig(selectedCity)}
                    onSend={onTalkWithAi}
                  />
                )}
              </aside>
            )}

            <div className="learn-city-dir">
              <div className="learn-city-dir-head">
                <span>Cities ({filteredCities.length})</span>
                {isCityFiltered && (
                  <button
                    type="button"
                    className="learn-clear-btn pressable"
                    onClick={() => {
                      setCitySearch("");
                      setCityRegionFilter("All");
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="learn-city-list">
                {filteredCities.map((c) => {
                  const active = c.id === selectedCity?.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`learn-city-row${active ? " active" : ""}`}
                      onClick={() => setSelectedCityId(c.id)}
                    >
                      <span className="learn-city-row-zh">{c.zh}</span>
                      <span className="learn-city-row-en">{c.en}</span>
                      <span className="learn-city-row-prov">{c.province}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== 6. EVERYDAY CHENGYU VIEW ====================
  if (view.kind === "chengyu") {
    const isCyFiltered = chengyuTheme !== "All" || chengyuSearch.trim().length > 0;
    const onQueueChengyu = onQueueAnkiCard
      ? handleLearnQueueCard("Chengyu")
      : undefined;

    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => setView({ kind: "catalogue" })}
          >
            <ArrowLeft size={15} />
            <span>Learn China</span>
          </button>
          <div className="learn-subpage-actions">
            {renderExportButton(
              "chengyu",
              isCyFiltered,
              filteredChengyu.map((c) => c.id)
            )}
          </div>
        </div>

        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">Everyday Chengyu</h1>
            <p className="learn-subtitle">
              Hover any Chinese word to see its meaning or queue it into Anki Card Creator.
            </p>
          </div>
        </header>

        {exportError && (
          <div className="grammar-error-box" role="alert">
            {exportError}
          </div>
        )}

        <div className="learn-filter-strip">
          <div className="learn-search-wrap">
            <Search size={14} className="learn-search-icon" />
            <input
              type="text"
              className="learn-search-input"
              value={chengyuSearch}
              onChange={(e) => setChengyuSearch(e.target.value)}
              placeholder="Search idiom, pinyin, or meaning…"
            />
          </div>
          <div className="learn-chip-row">
            {chengyuThemes.map((t) => (
              <button
                key={t}
                type="button"
                className={`learn-chip pressable${chengyuTheme === t ? " active" : ""}`}
                onClick={() => setChengyuTheme(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="learn-chengyu-grid">
          <div className="learn-chengyu-list">
            {filteredChengyu.map((cy) => {
              const active = cy.id === selectedChengyu?.id;
              return (
                <button
                  key={cy.id}
                  type="button"
                  className={`learn-chengyu-row${active ? " active" : ""}`}
                  onClick={() => setSelectedChengyuId(cy.id)}
                >
                  <div className="learn-chengyu-row-top">
                    <strong>{cy.zh}</strong>
                    <span className="learn-chengyu-row-py">{cy.pinyin}</span>
                  </div>
                  <span className="learn-chengyu-row-en">{cy.meaning}</span>
                </button>
              );
            })}
          </div>

          {selectedChengyu && (
            <article className="learn-detail-card">
              <div className="learn-detail-head">
                <span className="learn-region-text">
                  {selectedChengyu.theme} · {selectedChengyu.frequency}
                </span>
                <button
                  type="button"
                  className={`conv-part-speak-btn pressable${
                    speakingKey === `cy:${selectedChengyu.id}` ? " is-speaking" : ""
                  }`}
                  onClick={() =>
                    void handleLearnSpeak(
                      `cy:${selectedChengyu.id}`,
                      selectedChengyu.zh
                    )
                  }
                  disabled={loadingAudioKey === `cy:${selectedChengyu.id}`}
                  title="Listen to pronunciation"
                  aria-label="Listen to pronunciation"
                >
                  {loadingAudioKey === `cy:${selectedChengyu.id}` ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Volume2 size={15} />
                  )}
                </button>
              </div>

              <div className="learn-detail-title-group">
                <div className="learn-detail-zh">
                  <HoverChineseTokens
                    tokens={selectedChengyu.zh_tokens}
                    fallbackText={selectedChengyu.zh}
                    sentenceZh={selectedChengyu.example_zh}
                    queuedWords={queuedAnkiWords}
                    onCreateCard={onQueueChengyu}
                  />
                </div>
                <div className="learn-detail-py">{selectedChengyu.pinyin}</div>
                <h2 className="learn-detail-en">{selectedChengyu.meaning}</h2>
                <p className="learn-cy-literal">
                  Literally: “{selectedChengyu.literal}”
                </p>
              </div>

              {/* 4-Character Breakdown */}
              <div className="learn-detail-section">
                <span className="learn-meta-kicker">Character Breakdown</span>
                <div className="learn-char-grid">
                  {selectedChengyu.chars.map((c, idx) => (
                    <div key={idx} className="learn-char-tile">
                      <span className="learn-char-hanzi">{c.ch}</span>
                      <span className="learn-char-py">{c.py}</span>
                      <span className="learn-char-gloss">{c.gloss}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="learn-detail-section">
                <span className="learn-meta-kicker">Origin</span>
                <p className="learn-city-fact">{selectedChengyu.origin}</p>
              </div>

              <div className="learn-example-box">
                <div className="learn-example-head">
                  <span className="learn-meta-kicker">Example in Context</span>
                  <button
                    type="button"
                    className={`conv-part-speak-btn pressable${
                      speakingKey === `cyex:${selectedChengyu.id}` ? " is-speaking" : ""
                    }`}
                    onClick={() =>
                      void handleLearnSpeak(
                        `cyex:${selectedChengyu.id}`,
                        selectedChengyu.example_zh
                      )
                    }
                    disabled={loadingAudioKey === `cyex:${selectedChengyu.id}`}
                    title="Listen to example sentence"
                    aria-label="Listen to example sentence"
                  >
                    {loadingAudioKey === `cyex:${selectedChengyu.id}` ? (
                      <Loader2 size={13} className="spin" />
                    ) : (
                      <Volume2 size={14} />
                    )}
                  </button>
                </div>
                <div className="learn-example-zh">
                  <HoverChineseTokens
                    tokens={selectedChengyu.example_tokens}
                    fallbackText={selectedChengyu.example_zh}
                    sentenceZh={selectedChengyu.example_zh}
                    queuedWords={queuedAnkiWords}
                    onCreateCard={onQueueChengyu}
                  />
                </div>
                <div className="learn-example-py">{selectedChengyu.example_pinyin}</div>
                <div className="learn-example-en">{selectedChengyu.example_en}</div>
              </div>

              {onTalkWithAi && (
                <LearnAiChatBox
                  topicLabel={selectedChengyu.zh}
                  contextPrefix={`[Topic: Chengyu ${selectedChengyu.zh} (${selectedChengyu.pinyin}) — "${selectedChengyu.meaning}"]`}
                  defaultPrompt={`Give me 2 natural everyday situations where a native speaker would say ${selectedChengyu.zh} (${selectedChengyu.pinyin}), and let me try using it in a sentence!`}
                  onSend={onTalkWithAi}
                />
              )}
            </article>
          )}
        </div>
        {renderQueuedToast()}
      </div>
    );
  }

  // ==================== 7. CHINESE HOLIDAYS & FESTIVALS CALENDAR VIEW ====================
  if (view.kind === "holidays") {
    const isHolFiltered = holidayFilter !== "All";
    const onQueueHoliday = onQueueAnkiCard
      ? handleLearnQueueCard("Holidays")
      : undefined;

    const formatHolidayYearDate = (h: LearnHoliday) => {
      const info = h.dates_by_year?.[calendarYear];
      if (!info) return h.date_label;
      const start = new Date(Number(calendarYear), info.month - 1, info.day);
      const fmtShort = (d: Date) =>
        d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const weekday = start.toLocaleDateString("en-US", { weekday: "short" });
      if ((info.span || 1) > 1) {
        const end = new Date(
          Number(calendarYear),
          info.month - 1,
          info.day + info.span - 1
        );
        return `${fmtShort(start)} – ${fmtShort(end)}, ${calendarYear}`;
      }
      return `${weekday}, ${fmtShort(start)}, ${calendarYear}`;
    };

    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => setView({ kind: "catalogue" })}
          >
            <ArrowLeft size={15} />
            <span>Learn China</span>
          </button>
          <div className="learn-subpage-actions">
            {renderExportButton(
              "holidays",
              isHolFiltered,
              filteredHolidays.map((h) => h.id)
            )}
          </div>
        </div>

        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">Chinese Holidays Calendar</h1>
            <p className="learn-subtitle">
              Tap any highlighted date or festival to inspect traditions, festive foods, and greetings — hover Chinese words to queue Anki cards.
            </p>
          </div>
        </header>

        {exportError && (
          <div className="grammar-error-box" role="alert">
            {exportError}
          </div>
        )}

        {/* Calendar Toolbar: Filters + Year Switcher + Legend */}
        <div className="learn-cal-toolbar">
          <div className="learn-chip-row">
            {["All", "Public Days Off", "Traditional", "Public & Modern"].map(
              (flt) => (
                <button
                  key={flt}
                  type="button"
                  className={`learn-chip pressable${
                    holidayFilter === flt ? " active" : ""
                  }`}
                  onClick={() => setHolidayFilter(flt)}
                >
                  {flt}
                </button>
              )
            )}
          </div>

          <div className="learn-cal-toolbar-right">
            <div className="learn-cal-legend" aria-label="Calendar legend">
              <span className="learn-cal-legend-item">
                <i className="is-public" /> Days Off
              </span>
              <span className="learn-cal-legend-item">
                <i className="is-cultural" /> Cultural
              </span>
            </div>
            <div className="learn-seg" role="tablist" aria-label="Calendar year">
              <button
                type="button"
                role="tab"
                aria-selected={calendarYear === "2026"}
                className={`learn-seg-btn${calendarYear === "2026" ? " active" : ""}`}
                onClick={() => setCalendarYear("2026")}
              >
                2026
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={calendarYear === "2027"}
                className={`learn-seg-btn${calendarYear === "2027" ? " active" : ""}`}
                onClick={() => setCalendarYear("2027")}
              >
                2027
              </button>
            </div>
          </div>
        </div>

        {/* Split Apple Calendar Layout: 12-Month Grid + Sticky Inspector */}
        <div className="learn-cal-layout">
          <section
            className="learn-cal-grid"
            aria-label={`${calendarYear} Chinese holidays calendar`}
          >
            {calendarMonths.map((month) => {
              const hasActiveHoliday = month.items.some(
                (it) => it.holiday.id === selectedHoliday?.id
              );
              return (
                <div
                  key={month.num}
                  className={`learn-cal-month${
                    hasActiveHoliday ? " is-active-month" : ""
                  }`}
                >
                  <div className="learn-cal-month-head">
                    <span className="learn-cal-month-name">{month.name}</span>
                    <span className="learn-cal-month-zh">{month.zh}</span>
                  </div>

                  <div className="learn-cal-weekdays" aria-hidden="true">
                    {["M", "T", "W", "T", "F", "S", "S"].map((wd, idx) => (
                      <span key={idx}>{wd}</span>
                    ))}
                  </div>

                  <div className="learn-cal-days">
                    {month.cells.map((cell, cIdx) => {
                      if (cell.day === null) {
                        return (
                          <span
                            key={`b-${cIdx}`}
                            className="learn-cal-day is-blank"
                          />
                        );
                      }
                      const targetHol = cell.primary || cell.span;
                      if (!targetHol) {
                        return (
                          <span key={cell.day} className="learn-cal-day">
                            {cell.day}
                          </span>
                        );
                      }
                      const inFilter = filteredHolidayIds.has(targetHol.id);
                      const isSelected = selectedHoliday?.id === targetHol.id;
                      const isPrimary = Boolean(cell.primary);
                      const isPublic = targetHol.public_holiday;

                      const cls = [
                        "learn-cal-day",
                        "is-event",
                        isPrimary ? "is-primary" : "is-span",
                        isPublic ? "is-public" : "is-cultural",
                        isSelected ? "is-selected" : "",
                        !inFilter ? "is-dimmed" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");

                      return (
                        <button
                          key={cell.day}
                          type="button"
                          className={cls}
                          onClick={() => {
                            if (!inFilter) setHolidayFilter("All");
                            setSelectedHolidayId(targetHol.id);
                          }}
                          title={`${targetHol.zh} · ${targetHol.en} (${targetHol.days_off})`}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>

                  {month.items.length > 0 && (
                    <div className="learn-cal-month-list">
                      {month.items.map(({ holiday, day }) => {
                        const inFilter = filteredHolidayIds.has(holiday.id);
                        const active = selectedHoliday?.id === holiday.id;
                        return (
                          <button
                            key={holiday.id}
                            type="button"
                            className={`learn-cal-pill pressable${
                              active ? " active" : ""
                            }${!inFilter ? " is-dimmed" : ""}`}
                            onClick={() => {
                              if (!inFilter) setHolidayFilter("All");
                              setSelectedHolidayId(holiday.id);
                            }}
                          >
                            <span
                              className={`learn-cal-pill-dot${
                                holiday.public_holiday
                                  ? " is-public"
                                  : " is-cultural"
                              }`}
                            />
                            <span className="learn-cal-pill-day">{day}</span>
                            <span className="learn-cal-pill-zh">
                              {holiday.zh}
                            </span>
                            <span className="learn-cal-pill-en">
                              {holiday.en.replace(/\s*\([^)]*\)/g, "")}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Sticky Selected Holiday Detail Inspector */}
          {selectedHoliday && (
            <aside className="learn-cal-inspector">
              <article className="learn-event-card learn-cal-detail-card">
                <div className="learn-event-top">
                  <div className="learn-detail-badges">
                    <span className="learn-badge-soft">
                      {selectedHoliday.kind}
                    </span>
                    <span
                      className={`learn-badge-soft${
                        selectedHoliday.public_holiday ? " is-public-hol" : ""
                      }`}
                    >
                      {selectedHoliday.days_off}
                    </span>
                  </div>
                </div>

                <div className="learn-cal-date-banner">
                  <Calendar size={14} />
                  <strong>{formatHolidayYearDate(selectedHoliday)}</strong>
                  <span className="learn-cal-lunar-rule">
                    {selectedHoliday.date_label}
                  </span>
                </div>

                <div className="learn-hol-hero-row">
                  <div>
                    <div className="learn-detail-zh">
                      <HoverChineseTokens
                        tokens={selectedHoliday.zh_tokens}
                        fallbackText={selectedHoliday.zh}
                        sentenceZh={selectedHoliday.greeting_zh}
                        queuedWords={queuedAnkiWords}
                        onCreateCard={onQueueHoliday}
                      />
                    </div>
                    <div className="learn-detail-py">
                      {selectedHoliday.pinyin}
                    </div>
                    <h2 className="learn-detail-en">{selectedHoliday.en}</h2>
                  </div>
                  <button
                    type="button"
                    className={`conv-part-speak-btn pressable${
                      speakingKey === `hol:${selectedHoliday.id}`
                        ? " is-speaking"
                        : ""
                    }`}
                    onClick={() =>
                      void handleLearnSpeak(
                        `hol:${selectedHoliday.id}`,
                        selectedHoliday.zh
                      )
                    }
                    disabled={loadingAudioKey === `hol:${selectedHoliday.id}`}
                    title="Listen to holiday name"
                    aria-label="Listen to holiday name"
                  >
                    {loadingAudioKey === `hol:${selectedHoliday.id}` ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Volume2 size={15} />
                    )}
                  </button>
                </div>

                <p className="learn-event-summary">{selectedHoliday.summary}</p>

                <div className="learn-detail-section">
                  <span className="learn-meta-kicker">
                    Traditions &amp; What to Expect
                  </span>
                  <ul className="learn-highlights-list">
                    {selectedHoliday.customs.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>

                {selectedHoliday.foods.length > 0 && (
                  <div className="learn-detail-section">
                    <span className="learn-meta-kicker">
                      <Utensils size={11} /> Traditional Foods
                    </span>
                    <div className="learn-hol-foods">
                      {selectedHoliday.foods.map((fd, idx) => (
                        <div key={idx} className="learn-hol-food-item">
                          <span className="learn-hol-food-zh">
                            <HoverChineseTokens
                              tokens={fd.tokens}
                              fallbackText={fd.zh}
                              sentenceZh={`${selectedHoliday.zh}通常吃${fd.zh}。`}
                              queuedWords={queuedAnkiWords}
                              onCreateCard={onQueueHoliday}
                            />
                          </span>
                          <span className="learn-hol-food-en">{fd.en}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="learn-example-box">
                  <div className="learn-example-head">
                    <span className="learn-meta-kicker">
                      What to Say (Greeting)
                    </span>
                    <button
                      type="button"
                      className={`conv-part-speak-btn pressable${
                        speakingKey === `holg:${selectedHoliday.id}`
                          ? " is-speaking"
                          : ""
                      }`}
                      onClick={() =>
                        void handleLearnSpeak(
                          `holg:${selectedHoliday.id}`,
                          selectedHoliday.greeting_zh
                        )
                      }
                      disabled={loadingAudioKey === `holg:${selectedHoliday.id}`}
                      title="Listen to greeting"
                      aria-label="Listen to greeting"
                    >
                      {loadingAudioKey === `holg:${selectedHoliday.id}` ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Volume2 size={14} />
                      )}
                    </button>
                  </div>
                  <div className="learn-example-zh">
                    <HoverChineseTokens
                      tokens={selectedHoliday.greeting_tokens}
                      fallbackText={selectedHoliday.greeting_zh}
                      sentenceZh={selectedHoliday.greeting_zh}
                      queuedWords={queuedAnkiWords}
                      onCreateCard={onQueueHoliday}
                    />
                  </div>
                  <div className="learn-example-py">
                    {selectedHoliday.greeting_pinyin}
                  </div>
                  <div className="learn-example-en">
                    {selectedHoliday.greeting_en}
                  </div>
                </div>

                {onTalkWithAi && (
                  <div className="learn-event-foot">
                    <LearnAiChatBox
                      topicLabel={selectedHoliday.en}
                      contextPrefix={`[Topic: Chinese Holiday ${selectedHoliday.en} (${selectedHoliday.zh}, ${selectedHoliday.pinyin}), ${formatHolidayYearDate(selectedHoliday)}]`}
                      defaultPrompt={`Tell me what it's really like experiencing ${selectedHoliday.en} (${selectedHoliday.zh}) in China, and teach me natural things to say to friends during it!`}
                      onSend={onTalkWithAi}
                    />
                  </div>
                )}
              </article>
            </aside>
          )}
        </div>
        {renderQueuedToast()}
      </div>
    );
  }

  // ==================== 8. CHINESE RESTAURANT MENUS VIEW ====================
  if (view.kind === "menus") {
    const onQueueMenu = onQueueAnkiCard
      ? handleLearnQueueCard("Menu")
      : undefined;

    return (
      <div className="learn-shell">
        <div className="learn-subpage-bar">
          <button
            type="button"
            className="learn-back-btn pressable"
            onClick={() => setView({ kind: "catalogue" })}
          >
            <ArrowLeft size={15} />
            <span>Learn China</span>
          </button>
          <div className="learn-subpage-actions">
            <button
              type="button"
              className={`learn-back-btn pressable${hideMenuEnglish ? " is-active" : ""}`}
              onClick={() => setHideMenuEnglish((v) => !v)}
              title="Hide English translations to test reading the Chinese menu"
            >
              {hideMenuEnglish ? <Eye size={14} /> : <EyeOff size={14} />}
              <span>{hideMenuEnglish ? "Show English" : "Hide English"}</span>
            </button>
            {renderExportButton(
              "menus",
              false,
              menus.map((m) => m.id)
            )}
          </div>
        </div>

        <header className="learn-hero">
          <div className="learn-hero-copy">
            <h1 className="learn-title">Chinese Restaurant Menus</h1>
            <p className="learn-subtitle">
              Real-style regional menus with hoverable characters, Mandarin pronunciation, and ordering phrases. Hover any word to save it to Anki.
            </p>
          </div>
        </header>

        {exportError && (
          <div className="grammar-error-box" role="alert">
            {exportError}
          </div>
        )}

        {/* Restaurant Selector Pills */}
        <div className="learn-chip-row">
          {menus.map((m) => {
            const active = m.id === selectedMenu?.id;
            return (
              <button
                key={m.id}
                type="button"
                className={`learn-chip pressable${active ? " active" : ""}`}
                onClick={() => setSelectedMenuId(m.id)}
                style={
                  active
                    ? { background: m.accent, borderColor: m.accent, color: "#fff" }
                    : undefined
                }
              >
                <span
                  className="learn-era-dot"
                  style={{ background: active ? "#fff" : m.accent }}
                />
                {m.name_en}
              </button>
            );
          })}
        </div>

        {/* Authentic Menu Card */}
        {selectedMenu && (
          <article className="learn-menu-sheet">
            <header
              className="learn-menu-banner"
              style={{ borderBottomColor: `color-mix(in srgb, ${selectedMenu.accent} 28%, var(--hairline))` }}
            >
              <div>
                <span
                  className="learn-meta-kicker"
                  style={{ color: selectedMenu.accent }}
                >
                  {selectedMenu.region} · Menu Guide
                </span>
                <div className="learn-menu-title-zh">
                  <HoverChineseTokens
                    tokens={selectedMenu.name_tokens}
                    fallbackText={selectedMenu.name_zh}
                    sentenceZh={selectedMenu.name_zh}
                    queuedWords={queuedAnkiWords}
                    onCreateCard={onQueueMenu}
                  />
                </div>
                {!hideMenuEnglish && (
                  <>
                    <div className="learn-menu-title-en">{selectedMenu.name_en}</div>
                    <p className="learn-menu-vibe">{selectedMenu.vibe}</p>
                  </>
                )}
              </div>
              <button
                type="button"
                className="learn-back-btn pressable"
                onClick={() => void handleExport("menus", [selectedMenu.id])}
                disabled={exportState === "exporting"}
                title={`Export only ${selectedMenu.name_en} dishes to Anki`}
              >
                <Download size={13} />
                <span>Export This Menu</span>
              </button>
            </header>

            <div className="learn-menu-sections">
              {selectedMenu.sections.map((sec, sIdx) => (
                <section key={sIdx} className="learn-menu-section">
                  <div className="learn-menu-sec-head">
                    <h3 className="learn-menu-sec-zh">
                      <HoverChineseTokens
                        tokens={sec.title_tokens}
                        fallbackText={sec.title_zh}
                        sentenceZh={sec.title_zh}
                        queuedWords={queuedAnkiWords}
                        onCreateCard={onQueueMenu}
                      />
                    </h3>
                    {!hideMenuEnglish && (
                      <span className="learn-menu-sec-en">{sec.title_en}</span>
                    )}
                  </div>

                  <div className="learn-menu-dish-grid">
                    {sec.dishes.map((dish, dIdx) => {
                      const dKey = `dish:${selectedMenu.id}:${sIdx}:${dIdx}`;
                      return (
                        <div key={dIdx} className="learn-menu-dish">
                          <div className="learn-menu-dish-top">
                            <div className="learn-menu-dish-name-row">
                              <span className="learn-menu-dish-zh">
                                <HoverChineseTokens
                                  tokens={dish.zh_tokens}
                                  fallbackText={dish.zh}
                                  sentenceZh={`我想点一份${dish.zh}。`}
                                  queuedWords={queuedAnkiWords}
                                  onCreateCard={onQueueMenu}
                                />
                              </span>
                              <button
                                type="button"
                                className={`conv-part-speak-btn pressable${
                                  speakingKey === dKey ? " is-speaking" : ""
                                }`}
                                onClick={() => void handleLearnSpeak(dKey, dish.zh)}
                                disabled={loadingAudioKey === dKey}
                                title={`Hear ${dish.zh}`}
                                aria-label={`Hear ${dish.zh}`}
                              >
                                {loadingAudioKey === dKey ? (
                                  <Loader2 size={12} className="spin" />
                                ) : (
                                  <Volume2 size={13} />
                                )}
                              </button>
                            </div>
                            <span className="learn-menu-price">{dish.price}</span>
                          </div>

                          {!hideMenuEnglish && (
                            <>
                              <div className="learn-menu-dish-sub">
                                <span className="learn-menu-dish-py">{dish.pinyin}</span>
                                <span className="learn-dot-sep">·</span>
                                <strong>{dish.en}</strong>
                              </div>
                              <p className="learn-menu-dish-desc">{dish.desc}</p>
                            </>
                          )}

                          {dish.tags.length > 0 && (
                            <div className="learn-menu-tags">
                              {dish.tags.map((tg) => (
                                <span key={tg} className="learn-menu-tag">
                                  {tg}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            {/* Essential Ordering Phrases */}
            {selectedMenu.ordering_phrases.length > 0 && (
              <div className="learn-menu-phrases">
                <span className="learn-meta-kicker">How to Order Here</span>
                <div className="learn-menu-phrase-grid">
                  {selectedMenu.ordering_phrases.map((ph, idx) => {
                    const pKey = `ph:${selectedMenu.id}:${idx}`;
                    return (
                      <div key={idx} className="learn-menu-phrase-card">
                        <div className="learn-example-head">
                          <span className="learn-menu-phrase-zh">
                            <HoverChineseTokens
                              tokens={ph.zh_tokens}
                              fallbackText={ph.zh}
                              sentenceZh={ph.zh}
                              queuedWords={queuedAnkiWords}
                              onCreateCard={onQueueMenu}
                            />
                          </span>
                          <button
                            type="button"
                            className={`conv-part-speak-btn pressable${
                              speakingKey === pKey ? " is-speaking" : ""
                            }`}
                            onClick={() => void handleLearnSpeak(pKey, ph.zh)}
                            disabled={loadingAudioKey === pKey}
                            title="Listen to phrase"
                            aria-label="Listen to phrase"
                          >
                            {loadingAudioKey === pKey ? (
                              <Loader2 size={12} className="spin" />
                            ) : (
                              <Volume2 size={13} />
                            )}
                          </button>
                        </div>
                        {!hideMenuEnglish && (
                          <>
                            <span className="learn-example-py">{ph.pinyin}</span>
                            <span className="learn-example-en">{ph.en}</span>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {onTalkWithAi && (
              <div className="learn-event-foot">
                <LearnAiChatBox
                  topicLabel={selectedMenu.name_en}
                  contextPrefix={`[Topic: Roleplay ordering at a ${selectedMenu.name_en} (${selectedMenu.name_zh}) restaurant in China]`}
                  defaultPrompt={`Let's roleplay! You're the waiter at a ${selectedMenu.name_en} (${selectedMenu.name_zh}) restaurant — greet me in Chinese and ask what I'd like to order!`}
                  onSend={onTalkWithAi}
                />
              </div>
            )}
          </article>
        )}
        {renderQueuedToast()}
      </div>
    );
  }

  // ==================== 9. HISTORY TIMELINE VIEW ====================
  const activeGroups = groupMode === "era" ? ERA_ORDER : DYNASTY_ORDER;
  const activeColorMap = groupMode === "era" ? ERA_COLORS : DYNASTY_COLORS;

  return (
    <div className="learn-shell">
      <div className="learn-subpage-bar">
        <button
          type="button"
          className="learn-back-btn pressable"
          onClick={() => setView({ kind: "catalogue" })}
        >
          <ArrowLeft size={15} />
          <span>Learn China</span>
        </button>
        <div className="learn-subpage-actions">
          {renderExportButton(
            "history",
            isHistFiltered && groupFilter !== "All",
            visibleHistory.map((e) => e.id)
          )}
        </div>
      </div>

      <header className="learn-hero">
        <div className="learn-hero-copy">
          <h1 className="learn-title">Chinese History Timeline</h1>
          <p className="learn-subtitle">
            Browse by era or dynasty, zoom in to reveal detailed milestones, or drag smoothly across the timeline.
          </p>
        </div>
      </header>

      {exportError && (
        <div className="grammar-error-box" role="alert">
          {exportError}
        </div>
      )}

      {/* Grouping & Zoom Controls */}
      <div className="learn-tl-controls">
        <div className="learn-seg" role="tablist" aria-label="Timeline grouping">
          <button
            type="button"
            role="tab"
            aria-selected={groupMode === "era"}
            className={`learn-seg-btn${groupMode === "era" ? " active" : ""}`}
            onClick={() => {
              setGroupMode("era");
              setGroupFilter("All");
            }}
          >
            By Era
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={groupMode === "dynasty"}
            className={`learn-seg-btn${groupMode === "dynasty" ? " active" : ""}`}
            onClick={() => {
              setGroupMode("dynasty");
              setGroupFilter("All");
            }}
          >
            By Dynasty
          </button>
        </div>

        <button
          type="button"
          className={`learn-zoom-btn pressable${timelineZoomed ? " is-zoomed" : ""}`}
          onClick={() => setTimelineZoomed((z) => !z)}
          aria-pressed={timelineZoomed}
        >
          {timelineZoomed ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
          <span>
            {timelineZoomed
              ? `Zoom Out (Major ${majorHistoryCount})`
              : `Zoom In (All ${history.length})`}
          </span>
        </button>
      </div>

      {/* Group Filter Chips */}
      <div className="learn-chip-row">
        {["All", ...activeGroups].map((grp) => {
          const color = activeColorMap[grp];
          const active = groupFilter === grp;
          return (
            <button
              key={grp}
              type="button"
              className={`learn-chip pressable${active ? " active" : ""}`}
              onClick={() => setGroupFilter(grp)}
              style={
                active && color
                  ? { background: color, borderColor: color, color: "#fff" }
                  : undefined
              }
            >
              {color && (
                <span
                  className="learn-era-dot"
                  style={{ background: active ? "#fff" : color }}
                />
              )}
              {grp}
            </button>
          );
        })}
      </div>

      {/* Smooth Horizontal Timeline */}
      <div className="learn-timeline-card">
        <div className="learn-timeline-head">
          <span className="learn-meta-kicker">
            Timeline · {visibleHistory.length}{" "}
            {timelineZoomed ? "Detailed Events" : "Major Milestones"} · Drag or scroll horizontally
          </span>
          <div className="learn-step-controls">
            <button
              type="button"
              className="learn-step-btn pressable"
              onClick={() => stepHistory(-1)}
              disabled={selectedHistIdx <= 0}
              aria-label="Previous event"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="learn-step-count">
              {selectedHistIdx >= 0 ? selectedHistIdx + 1 : 1}/{visibleHistory.length}
            </span>
            <button
              type="button"
              className="learn-step-btn pressable"
              onClick={() => stepHistory(1)}
              disabled={selectedHistIdx >= visibleHistory.length - 1}
              aria-label="Next event"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>

        <div
          className={`learn-timeline-rail${isDraggingTimeline ? " is-dragging" : ""}`}
          ref={timelineRailRef}
          role="listbox"
          aria-label="Chinese history timeline"
          onWheel={handleTimelineWheel}
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={handleTimelinePointerEnd}
          onPointerLeave={handleTimelinePointerEnd}
          onPointerCancel={handleTimelinePointerEnd}
        >
          <div className="learn-timeline-track">
            {visibleHistory.map((ev, idx) => {
              const active = ev.id === selectedEvent?.id;
              const dotColor =
                groupMode === "era"
                  ? ev.era_color || ERA_COLORS[ev.era] || "var(--accent)"
                  : ev.dynasty_color || DYNASTY_COLORS[ev.dynasty_group] || "var(--accent)";
              const isTop = idx % 2 === 0;
              return (
                <button
                  key={ev.id}
                  ref={(el) => {
                    nodeRefs.current[ev.id] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`learn-tl-node${active ? " active" : ""}${
                    ev.level === "detail" ? " is-detail" : ""
                  }${isTop ? " is-top" : " is-bottom"}`}
                  onClick={() => {
                    if (dragStateRef.current.moved) return;
                    focusHistoryNode(ev.id);
                  }}
                  onFocus={() => setSelectedEventId(ev.id)}
                  style={{ "--tl-color": dotColor } as React.CSSProperties}
                >
                  <span className="learn-tl-label">
                    <span className="learn-tl-year">{ev.year_label}</span>
                    <span className="learn-tl-title">{ev.title}</span>
                  </span>
                  <span className="learn-tl-stem" aria-hidden="true" />
                  <span className="learn-tl-dot" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Selected Event Card */}
      {selectedEvent && (() => {
        const accentColor =
          groupMode === "era"
            ? selectedEvent.era_color
            : selectedEvent.dynasty_color || selectedEvent.era_color;
        return (
          <article className="learn-event-card">
            <div className="learn-event-top">
              <div className="learn-detail-badges">
                <span
                  className="learn-era-badge"
                  style={{
                    background: `color-mix(in srgb, ${accentColor} 14%, transparent)`,
                    color: accentColor,
                    borderColor: `color-mix(in srgb, ${accentColor} 32%, transparent)`,
                  }}
                >
                  {groupMode === "era"
                    ? selectedEvent.era
                    : selectedEvent.dynasty_group}
                </span>
                <span className="learn-badge-soft">{selectedEvent.dynasty}</span>
                {selectedEvent.level === "detail" && (
                  <span className="learn-badge-soft">Detailed Event</span>
                )}
              </div>
              <span
                className="learn-event-year"
                style={{ color: accentColor }}
              >
                {selectedEvent.year_label}
              </span>
            </div>

            <div className="learn-event-titles">
              <h2 className="learn-event-title">{selectedEvent.title}</h2>
              <div className="learn-event-zh-row">
                <span className="learn-event-zh">{selectedEvent.zh}</span>
                <span className="learn-event-py">{selectedEvent.pinyin}</span>
              </div>
            </div>

            <p className="learn-event-summary">{selectedEvent.summary}</p>

            <div className="learn-event-grid">
              <div className="learn-detail-section">
                <span className="learn-meta-kicker">Learn More</span>
                <ul className="learn-highlights-list">
                  {selectedEvent.details.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              </div>

              <div className="learn-event-side">
                {selectedEvent.key_figures &&
                  selectedEvent.key_figures.length > 0 && (
                    <div className="learn-detail-section">
                      <span className="learn-meta-kicker">
                        <Users size={11} style={{ display: "inline", marginRight: 4 }} />
                        Key Figures
                      </span>
                      <div className="learn-chip-row">
                        {selectedEvent.key_figures.map((fig) => (
                          <span key={fig} className="learn-fig-pill">
                            {fig}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                <div
                  className="learn-sig-box"
                  style={{
                    borderColor: `color-mix(in srgb, ${accentColor} 30%, var(--hairline))`,
                    background: `color-mix(in srgb, ${accentColor} 8%, transparent)`,
                  }}
                >
                  <span className="learn-meta-kicker">Historical Significance</span>
                  <p>{selectedEvent.significance}</p>
                </div>
              </div>
            </div>

            {onTalkWithAi && (
              <div className="learn-event-foot">
                <LearnAiChatBox
                  {...getEventAiConfig(selectedEvent)}
                  onSend={onTalkWithAi}
                />
              </div>
            )}
          </article>
        );
      })()}
    </div>
  );
}
