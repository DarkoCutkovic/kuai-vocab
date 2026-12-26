import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Landmark,
  Loader2,
  Map as MapIcon,
  MapPin,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  center: projectLatLng(feat.center[1], feat.center[0]),
  d: buildFeaturePath(feat.polygons),
}));

const CATEGORY_TABS: Array<{
  id: LearnCategory;
  label: string;
  icon: typeof MapIcon;
  hint: string;
}> = [
  {
    id: "provinces",
    label: "Provinces",
    icon: MapIcon,
    hint: "34 divisions",
  },
  {
    id: "cities",
    label: "100 Cities",
    icon: Building2,
    hint: "Major hubs",
  },
  {
    id: "history",
    label: "History",
    icon: Clock,
    hint: "Timeline",
  },
];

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

const REGION_TINTS: Record<string, string> = {
  "North China": "rgba(0, 113, 227, 0.14)",
  "East China": "rgba(16, 185, 129, 0.14)",
  "South China": "rgba(245, 158, 11, 0.14)",
  Southwest: "rgba(168, 85, 247, 0.14)",
  "Central China": "rgba(236, 72, 153, 0.13)",
  Northeast: "rgba(14, 165, 233, 0.15)",
  Northwest: "rgba(234, 88, 12, 0.13)",
};

export function LearnWorkspace() {
  const [category, setCategory] = useState<LearnCategory>("provinces");
  const [provinces, setProvinces] = useState<LearnProvince[]>([]);
  const [cities, setCities] = useState<LearnCity[]>([]);
  const [history, setHistory] = useState<LearnHistoryEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // Provinces selection & filter
  const [selectedProvId, setSelectedProvId] = useState<string>("p_bj");
  const [hoveredProvName, setHoveredProvName] = useState<string | null>(null);
  const [provRegionFilter, setProvRegionFilter] = useState<string>("All");
  const [provSearch, setProvSearch] = useState("");

  // Cities selection & filter
  const [selectedCityId, setSelectedCityId] = useState<string>("c_cd");
  const [hoveredCityId, setHoveredCityId] = useState<string | null>(null);
  const [cityRegionFilter, setCityRegionFilter] = useState<string>("All");
  const [citySearch, setCitySearch] = useState("");

  // History Zeitstrahl state
  const [selectedEventId, setSelectedEventId] = useState<string>("h_qin");
  const [eraFilter, setEraFilter] = useState<string>("All");
  const timelineRailRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});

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

  // Derived maps & filters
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

  const provRegions = useMemo(() => {
    const set = new Set<string>();
    for (const p of provinces) if (p.region) set.add(p.region);
    return ["All", ...Array.from(set)];
  }, [provinces]);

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

  const selectedProvince = useMemo(
    () =>
      provinces.find((p) => p.id === selectedProvId) ||
      filteredProvinces[0] ||
      provinces[0] ||
      null,
    [provinces, filteredProvinces, selectedProvId]
  );

  const cityRegions = useMemo(() => {
    const set = new Set<string>();
    for (const c of cities) if (c.region) set.add(c.region);
    return ["All", ...Array.from(set)];
  }, [cities]);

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
    () =>
      cities.find((c) => c.id === selectedCityId) ||
      filteredCities[0] ||
      cities[0] ||
      null,
    [cities, filteredCities, selectedCityId]
  );

  const hoveredCity = useMemo(
    () => (hoveredCityId ? cities.find((c) => c.id === hoveredCityId) || null : null),
    [cities, hoveredCityId]
  );

  const filteredHistory = useMemo(() => {
    if (eraFilter === "All") return history;
    return history.filter((ev) => ev.era === eraFilter);
  }, [history, eraFilter]);

  const selectedEvent = useMemo(
    () =>
      filteredHistory.find((e) => e.id === selectedEventId) ||
      filteredHistory[0] ||
      null,
    [filteredHistory, selectedEventId]
  );

  // Smoothly scroll selected Zeitstrahl node to center
  const focusHistoryNode = useCallback((id: string) => {
    setSelectedEventId(id);
    const el = nodeRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }, []);

  useEffect(() => {
    if (category === "history" && selectedEvent) {
      const t = window.setTimeout(() => {
        nodeRefs.current[selectedEvent.id]?.scrollIntoView({
          behavior: "smooth",
          inline: "center",
          block: "nearest",
        });
      }, 120);
      return () => window.clearTimeout(t);
    }
  }, [category, eraFilter]);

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
      if (filteredHistory.length === 0) return;
      const idx = filteredHistory.findIndex((e) => e.id === selectedEvent?.id);
      const nextIdx = Math.max(0, Math.min(filteredHistory.length - 1, idx + delta));
      focusHistoryNode(filteredHistory[nextIdx].id);
    },
    [filteredHistory, selectedEvent, focusHistoryNode]
  );

  // Keyboard arrow stepping when not typing in an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (category === "provinces") stepProvince(-1);
        else if (category === "cities") stepCity(-1);
        else stepHistory(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (category === "provinces") stepProvince(1);
        else if (category === "cities") stepCity(1);
        else stepHistory(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [category, stepProvince, stepCity, stepHistory]);

  const activeExportCount =
    category === "provinces"
      ? filteredProvinces.length
      : category === "cities"
      ? filteredCities.length
      : filteredHistory.length;

  const isFiltered =
    (category === "provinces" &&
      (provRegionFilter !== "All" || provSearch.trim().length > 0)) ||
    (category === "cities" &&
      (cityRegionFilter !== "All" || citySearch.trim().length > 0)) ||
    (category === "history" && eraFilter !== "All");

  const handleExport = async () => {
    if (exportState === "exporting" || activeExportCount === 0) return;
    setExportError("");
    setExportState("exporting");
    try {
      const itemIds = isFiltered
        ? category === "provinces"
          ? filteredProvinces.map((p) => p.id)
          : category === "cities"
          ? filteredCities.map((c) => c.id)
          : filteredHistory.map((e) => e.id)
        : undefined;

      const blob = await exportLearnApkg(category, itemIds);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kuai_learn_${category}.apkg`;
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
      }, 2400);
    } catch (err) {
      setExportState("idle");
      setExportError(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const selectedProvIdx = filteredProvinces.findIndex(
    (p) => p.id === selectedProvince?.id
  );
  const selectedCityIdx = filteredCities.findIndex((c) => c.id === selectedCity?.id);
  const selectedHistIdx = filteredHistory.findIndex(
    (e) => e.id === selectedEvent?.id
  );

  return (
    <div className="learn-shell">
      {/* Header & Category Bar */}
      <div className="learn-hero">
        <div className="learn-hero-copy">
          <h1 className="learn-title">Learn China</h1>
          <p className="learn-subtitle">
            Explore China&apos;s provinces, major cities, and 4,000 years of history — then export clean, study-ready Anki decks.
          </p>
        </div>

        <button
          type="button"
          className={`learn-export-btn pressable${exportState === "done" ? " is-done" : ""}`}
          onClick={() => void handleExport()}
          disabled={loading || exportState === "exporting" || activeExportCount === 0}
          title={
            isFiltered
              ? `Export ${activeExportCount} filtered ${category} cards to Anki`
              : `Export all ${activeExportCount} ${category} cards to Anki`
          }
        >
          {exportState === "exporting" ? (
            <>
              <Loader2 size={15} className="spin" />
              <span>Building Deck…</span>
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
                Export {isFiltered ? `${activeExportCount} Filtered` : "Anki Deck"} (.apkg)
              </span>
            </>
          )}
        </button>
      </div>

      {exportError && (
        <div className="grammar-error-box" role="alert">
          {exportError}
        </div>
      )}

      {/* Segmented Category Switcher */}
      <div className="learn-cat-bar" role="tablist" aria-label="Learn categories">
        {CATEGORY_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`learn-cat-tab pressable${active ? " active" : ""}`}
              onClick={() => {
                setCategory(tab.id);
                setExportState("idle");
                setExportError("");
              }}
            >
              {active && (
                <motion.span
                  layoutId="learn-cat-pill"
                  className="learn-cat-pill"
                  transition={{ type: "spring", bounce: 0, duration: 0.32 }}
                />
              )}
              <Icon size={15} strokeWidth={2} className="learn-cat-icon" />
              <span className="learn-cat-label">{tab.label}</span>
              <span className="learn-cat-hint">{tab.hint}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="learn-loading-card">
          <Loader2 size={20} className="spin" />
          <span>Loading learning atlas…</span>
        </div>
      ) : loadError ? (
        <div className="grammar-error-box" role="alert">
          {loadError}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          {/* ==================== PROVINCES ==================== */}
          {category === "provinces" && (
            <motion.div
              key="provinces"
              className="learn-stage"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            >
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
                  {provRegions.map((reg) => (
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
                  <svg
                    viewBox={`0 0 ${MAP_W} ${MAP_H}`}
                    className="learn-china-svg"
                    role="img"
                    aria-label="Interactive map of China's 34 provinces and regions"
                  >
                    {PROVINCE_PATHS.map((feat) => {
                      const prov = provinceByMapName.get(feat.name);
                      const isSelected = Boolean(prov && prov.id === selectedProvince?.id);
                      const isHovered = hoveredProvName === feat.name;
                      const inFilter = Boolean(
                        prov && filteredProvinces.some((fp) => fp.id === prov.id)
                      );
                      const fill = isSelected
                        ? "var(--accent)"
                        : !inFilter
                        ? "var(--learn-map-muted)"
                        : isHovered
                        ? "color-mix(in srgb, var(--accent) 42%, var(--bg-surface))"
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
                            prov
                              ? `${prov.en} (${prov.zh}), capital ${prov.capital_en}`
                              : feat.name
                          }
                          aria-pressed={isSelected}
                          onMouseEnter={() => setHoveredProvName(feat.name)}
                          onMouseLeave={() => setHoveredProvName(null)}
                          onClick={() => {
                            if (prov) setSelectedProvId(prov.id);
                          }}
                          onKeyDown={(e) => {
                            if (prov && (e.key === "Enter" || e.key === " ")) {
                              e.preventDefault();
                              setSelectedProvId(prov.id);
                            }
                          }}
                        />
                      );
                    })}

                    {/* Selected province abbreviation marker */}
                    {selectedProvince &&
                      (() => {
                        const [cx, cy] = projectLatLng(
                          selectedProvince.lat,
                          selectedProvince.lng
                        );
                        return (
                          <g pointerEvents="none">
                            <circle cx={cx} cy={cy} r={14} className="learn-sel-halo" />
                            <circle cx={cx} cy={cy} r={5.5} className="learn-sel-dot" />
                          </g>
                        );
                      })()}
                  </svg>

                  {/* Hover badge */}
                  <div className="learn-map-footer">
                    <span className="learn-map-caption">
                      {hoveredProvName && provinceByMapName.get(hoveredProvName)
                        ? (() => {
                            const hp = provinceByMapName.get(hoveredProvName)!;
                            return `${hp.en} · ${hp.zh} (${hp.pinyin}) — Capital: ${hp.capital_en}`;
                          })()
                        : "Tap any province to inspect · Arrow keys step through"}
                    </span>
                  </div>
                </div>

                {/* Frosted Province Inspector */}
                {selectedProvince && (
                  <AnimatePresence mode="wait">
                    <motion.aside
                      key={selectedProvince.id}
                      className="learn-detail-card"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ type: "spring", bounce: 0, duration: 0.28 }}
                    >
                      <div className="learn-detail-head">
                        <div className="learn-detail-badges">
                          <span className="learn-badge-primary">
                            {selectedProvince.admin_type}
                          </span>
                          <span className="learn-badge-soft">{selectedProvince.region}</span>
                        </div>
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

                      <div className="learn-detail-hero">
                        <div className="learn-detail-title-group">
                          <div className="learn-detail-zh">{selectedProvince.zh}</div>
                          <div className="learn-detail-py">{selectedProvince.pinyin}</div>
                          <h2 className="learn-detail-en">{selectedProvince.en}</h2>
                        </div>
                        <div
                          className="learn-abbr-stamp"
                          title={`Single-character abbreviation: ${selectedProvince.abbr}`}
                        >
                          <span>{selectedProvince.abbr}</span>
                        </div>
                      </div>

                      <div className="learn-capital-box">
                        <Landmark size={15} className="learn-capital-icon" />
                        <div>
                          <span className="learn-meta-kicker">
                            {selectedProvince.admin_type === "Province" ||
                            selectedProvince.admin_type === "Autonomous Region"
                              ? "Capital"
                              : "Seat / City"}
                          </span>
                          <div className="learn-capital-val">
                            <strong>{selectedProvince.capital_en}</strong>
                            <span>
                              {selectedProvince.capital_zh} ·{" "}
                              {selectedProvince.capital_pinyin}
                            </span>
                          </div>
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

                      <div className="learn-card-note">
                        <Sparkles size={13} />
                        <span>
                          Anki export builds <strong>2 cards per province</strong>: map pinpoint → info, and name → location &amp; capital.
                        </span>
                      </div>
                    </motion.aside>
                  </AnimatePresence>
                )}
              </div>
            </motion.div>
          )}

          {/* ==================== 100 BIGGEST CITIES ==================== */}
          {category === "cities" && (
            <motion.div
              key="cities"
              className="learn-stage"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            >
              <div className="learn-filter-strip">
                <div className="learn-search-wrap">
                  <Search size={14} className="learn-search-icon" />
                  <input
                    type="text"
                    className="learn-search-input"
                    value={citySearch}
                    onChange={(e) => setCitySearch(e.target.value)}
                    placeholder="Search China's 100+ biggest cities (e.g. Chengdu, 杭州, Guangdong)…"
                  />
                </div>
                <div className="learn-chip-row">
                  {cityRegions.map((reg) => (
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
                  <svg
                    viewBox={`0 0 ${MAP_W} ${MAP_H}`}
                    className="learn-china-svg"
                    role="img"
                    aria-label="Interactive map of China's 100 biggest cities"
                  >
                    {PROVINCE_PATHS.map((feat) => {
                      const selProvMapName = selectedCity
                        ? provinceById.get(selectedCity.province_id)?.map_name
                        : "";
                      const isSelProv = Boolean(selProvMapName && feat.name === selProvMapName);
                      return (
                        <path
                          key={feat.name}
                          d={feat.d}
                          fill={
                            isSelProv
                              ? "color-mix(in srgb, var(--accent) 16%, var(--learn-map-land))"
                              : "var(--learn-map-land)"
                          }
                          className="learn-prov-path is-city-bg"
                        />
                      );
                    })}

                    {/* City pins */}
                    {filteredCities.map((c) => {
                      const [cx, cy] = projectLatLng(c.lat, c.lng);
                      const isSel = c.id === selectedCity?.id;
                      const isHov = c.id === hoveredCityId;
                      if (isSel) return null; // draw selected on top
                      return (
                        <circle
                          key={c.id}
                          cx={cx}
                          cy={cy}
                          r={isHov ? 7.5 : 4.6}
                          className={`learn-city-dot${isHov ? " is-hover" : ""}`}
                          tabIndex={0}
                          role="button"
                          aria-label={`${c.en} (${c.zh}), ${c.province}`}
                          onMouseEnter={() => setHoveredCityId(c.id)}
                          onMouseLeave={() => setHoveredCityId(null)}
                          onClick={() => setSelectedCityId(c.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedCityId(c.id);
                            }
                          }}
                        />
                      );
                    })}

                    {/* Selected city pin on top */}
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

                  <div className="learn-map-footer">
                    <span className="learn-map-caption">
                      {hoveredCity
                        ? `${hoveredCity.en} · ${hoveredCity.zh} (${hoveredCity.province})`
                        : `Showing ${filteredCities.length} of ${cities.length} cities · Click any dot to inspect`}
                    </span>
                  </div>
                </div>

                {/* City Detail + Directory */}
                <div className="learn-city-side">
                  {selectedCity && (
                    <AnimatePresence mode="wait">
                      <motion.aside
                        key={selectedCity.id}
                        className="learn-detail-card"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
                      >
                        <div className="learn-detail-head">
                          <div className="learn-detail-badges">
                            <span className="learn-badge-primary">
                              <MapPin size={11} /> {selectedCity.province}
                            </span>
                            {selectedCity.region && (
                              <span className="learn-badge-soft">{selectedCity.region}</span>
                            )}
                          </div>
                          <div className="learn-step-controls">
                            <span className="learn-step-count">
                              {selectedCityIdx >= 0 ? selectedCityIdx + 1 : 1}/
                              {filteredCities.length}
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

                        <div className="learn-detail-hero">
                          <div className="learn-detail-title-group">
                            <div className="learn-detail-zh">{selectedCity.zh}</div>
                            <div className="learn-detail-py">{selectedCity.pinyin}</div>
                            <h2 className="learn-detail-en">{selectedCity.en}</h2>
                          </div>
                        </div>

                        <p className="learn-city-fact">{selectedCity.fact}</p>
                      </motion.aside>
                    </AnimatePresence>
                  )}

                  <div className="learn-city-dir">
                    <div className="learn-city-dir-head">
                      <span>Cities ({filteredCities.length})</span>
                      {isFiltered && (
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
                            className={`learn-city-row pressable${active ? " active" : ""}`}
                            onClick={() => setSelectedCityId(c.id)}
                            onMouseEnter={() => setHoveredCityId(c.id)}
                            onMouseLeave={() => setHoveredCityId(null)}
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
            </motion.div>
          )}

          {/* ==================== HISTORY ZEITSTRAHL ==================== */}
          {category === "history" && (
            <motion.div
              key="history"
              className="learn-stage"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            >
              <div className="learn-filter-strip">
                <div className="learn-chip-row">
                  {["All", ...ERA_ORDER].map((era) => {
                    const color = ERA_COLORS[era];
                    const active = eraFilter === era;
                    return (
                      <button
                        key={era}
                        type="button"
                        className={`learn-chip pressable${active ? " active" : ""}`}
                        onClick={() => setEraFilter(era)}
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
                        {era}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Horizontal Zeitstrahl */}
              <div className="learn-timeline-card">
                <div className="learn-timeline-head">
                  <span className="learn-meta-kicker">
                    Interactive Timeline (Zeitstrahl) · {filteredHistory.length} Milestones
                  </span>
                  <div className="learn-step-controls">
                    <button
                      type="button"
                      className="learn-step-btn pressable"
                      onClick={() => stepHistory(-1)}
                      disabled={selectedHistIdx <= 0}
                      aria-label="Previous historical event"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span className="learn-step-count">
                      {selectedHistIdx >= 0 ? selectedHistIdx + 1 : 1}/{filteredHistory.length}
                    </span>
                    <button
                      type="button"
                      className="learn-step-btn pressable"
                      onClick={() => stepHistory(1)}
                      disabled={selectedHistIdx >= filteredHistory.length - 1}
                      aria-label="Next historical event"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>

                <div
                  className="learn-timeline-rail"
                  ref={timelineRailRef}
                  role="listbox"
                  aria-label="Chinese history timeline"
                >
                  <div className="learn-timeline-track">
                    {filteredHistory.map((ev, idx) => {
                      const active = ev.id === selectedEvent?.id;
                      const dotColor = ev.era_color || ERA_COLORS[ev.era] || "var(--accent)";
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
                          className={`learn-tl-node pressable${active ? " active" : ""}${
                            isTop ? " is-top" : " is-bottom"
                          }`}
                          onClick={() => focusHistoryNode(ev.id)}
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

              {/* Selected Event Detail Card */}
              {selectedEvent && (
                <AnimatePresence mode="wait">
                  <motion.article
                    key={selectedEvent.id}
                    className="learn-event-card"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ type: "spring", bounce: 0, duration: 0.32 }}
                  >
                    <div className="learn-event-top">
                      <div className="learn-detail-badges">
                        <span
                          className="learn-era-badge"
                          style={{
                            background: `color-mix(in srgb, ${selectedEvent.era_color} 14%, transparent)`,
                            color: selectedEvent.era_color,
                            borderColor: `color-mix(in srgb, ${selectedEvent.era_color} 32%, transparent)`,
                          }}
                        >
                          {selectedEvent.era}
                        </span>
                        <span className="learn-badge-soft">{selectedEvent.dynasty}</span>
                      </div>
                      <span
                        className="learn-event-year"
                        style={{ color: selectedEvent.era_color }}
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
                            borderColor: `color-mix(in srgb, ${selectedEvent.era_color} 30%, var(--hairline))`,
                            background: `color-mix(in srgb, ${selectedEvent.era_color} 8%, transparent)`,
                          }}
                        >
                          <span className="learn-meta-kicker">Historical Significance</span>
                          <p>{selectedEvent.significance}</p>
                        </div>
                      </div>
                    </div>
                  </motion.article>
                </AnimatePresence>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}
