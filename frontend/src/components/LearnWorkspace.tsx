import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Landmark,
  Loader2,
  Map as MapIcon,
  MapPin,
  MessageCircle,
  Search,
  Send,
  Users,
  Utensils,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { motion } from "motion/react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  exportLearnApkg,
  fetchLearnCities,
  fetchLearnHistory,
  fetchLearnProvinces,
  type LearnCategory,
  type LearnCity,
  type LearnHistoryEvent,
  type LearnProvince,
} from "../api";
import chinaMapRaw from "../data/chinaMap.json";

interface GeoMapFeature {
  name: string;
  center: [number, number];
  polygons: Array<Array<[number, number]>>;
}

interface LearnWorkspaceProps {
  onTalkWithAi?: (promptText: string) => void;
}

type LearnView =
  | { kind: "catalogue" }
  | { kind: "provinces" }
  | { kind: "province_detail"; provinceId: string }
  | { kind: "cities" }
  | { kind: "city_detail"; cityId: string }
  | { kind: "history" };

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

export function LearnWorkspace({ onTalkWithAi }: LearnWorkspaceProps) {
  const [view, setView] = useState<LearnView>({ kind: "catalogue" });
  const [provinces, setProvinces] = useState<LearnProvince[]>([]);
  const [cities, setCities] = useState<LearnCity[]>([]);
  const [history, setHistory] = useState<LearnHistoryEvent[]>([]);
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
    Promise.all([fetchLearnProvinces(), fetchLearnCities(), fetchLearnHistory()])
      .then(([provs, cts, hist]) => {
        if (cancelled) return;
        setProvinces(provs);
        setCities(cts);
        setHistory(hist);
        if (provs.length > 0 && !provs.some((p) => p.id === "p_bj")) {
          setSelectedProvId(provs[0].id);
        }
        if (cts.length > 0 && !cts.some((c) => c.id === "c_cd")) {
          setSelectedCityId(cts[0].id);
        }
        if (hist.length > 0 && !hist.some((h) => h.id === "h_qin")) {
          setSelectedEventId(hist[0].id);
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
    };
  }, []);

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

  // ==================== 4. PROVINCES MAP VIEW ====================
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

  // ==================== 6. HISTORY TIMELINE VIEW ====================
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
