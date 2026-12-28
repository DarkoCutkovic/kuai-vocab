import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import React, { useCallback, useMemo, useRef, useState } from "react";
import beijingMapRaw from "../data/beijingMap.json";
import beijingSubwayRaw from "../data/beijingSubway.json";

interface GeoMapFeature {
  name: string;
  center: [number, number];
  polygons: Array<Array<[number, number]>>;
}

interface BeijingSubwayGeoLine {
  id: string;
  name: string;
  zh: string;
  color: string;
  fact: string;
  points: Array<[number, number]>;
}

const BEIJING_FEATURES = (beijingMapRaw as { features: GeoMapFeature[] }).features;
const BEIJING_SUBWAY_LINES = (
  beijingSubwayRaw as unknown as { lines: BeijingSubwayGeoLine[] }
).lines;

const MAP_W = 860;
const MAP_H = 660;
const PAD = 24;
const SUBWAY_BOUNDS = {
  lngMin: 115.96,
  lngMax: 117.22,
  latMin: 39.48,
  latMax: 40.21,
};

function mercY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

function projectSubway(lat: number, lng: number): { x: number; y: number } {
  const mMin = mercY(SUBWAY_BOUNDS.latMin);
  const mMax = mercY(SUBWAY_BOUNDS.latMax);
  const x =
    PAD +
    ((lng - SUBWAY_BOUNDS.lngMin) /
      (SUBWAY_BOUNDS.lngMax - SUBWAY_BOUNDS.lngMin)) *
      (MAP_W - PAD * 2);
  const yNorm = (mMax - mercY(lat)) / (mMax - mMin);
  const y = PAD + yNorm * (MAP_H - PAD * 2);
  return { x, y };
}

function lngToTileX(lng: number, z: number): number {
  return Math.floor(((lng + 180) / 360) * Math.pow(2, z));
}

function latToTileY(lat: number, z: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
      Math.pow(2, z)
  );
}

function tileXToLng(tx: number, z: number): number {
  return (tx / Math.pow(2, z)) * 360 - 180;
}

function tileYToLat(ty: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * ty) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

const SUBWAY_TILES = (() => {
  const z = 11;
  const minX = lngToTileX(SUBWAY_BOUNDS.lngMin, z);
  const maxX = lngToTileX(SUBWAY_BOUNDS.lngMax, z);
  const minY = latToTileY(SUBWAY_BOUNDS.latMax, z);
  const maxY = latToTileY(SUBWAY_BOUNDS.latMin, z);
  const tiles: Array<{ key: string; url: string; x: number; y: number; w: number; h: number }> = [];
  for (let tx = minX; tx <= maxX; tx++) {
    for (let ty = minY; ty <= maxY; ty++) {
      const p1 = projectSubway(tileYToLat(ty, z), tileXToLng(tx, z));
      const p2 = projectSubway(tileYToLat(ty + 1, z), tileXToLng(tx + 1, z));
      tiles.push({
        key: `subway-tile-${z}-${tx}-${ty}`,
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${ty}/${tx}`,
        x: p1.x,
        y: p1.y,
        w: p2.x - p1.x + 0.6,
        h: p2.y - p1.y + 0.6,
      });
    }
  }
  return tiles;
})();

const SUBWAY_DISTRICT_PATHS = BEIJING_FEATURES.map((feat) => ({
  name: feat.name,
  d: feat.polygons
    .filter((ring) => ring && ring.length >= 3)
    .map((ring) => {
      const pts = ring.map(([lng, lat]) => {
        const p = projectSubway(lat, lng);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      });
      return `M${pts.join("L")}Z`;
    })
    .join(""),
}));

const SUBWAY_LINE_PATHS = BEIJING_SUBWAY_LINES.map((ln) => ({
  id: ln.id,
  name: ln.name,
  zh: ln.zh,
  color: ln.color,
  d: (() => {
    const pts = ln.points.map(([lng, lat]) => {
      const p = projectSubway(lat, lng);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    });
    return pts.length >= 2 ? `M${pts.join("L")}` : "";
  })(),
}));

export interface LearnSubwayMapProps {
  selectedLineId?: string | null;
  highlightedLineIds?: string[];
  neutralHighlightId?: string | null;
  guessLineId?: string | null;
  interactive?: boolean;
  dimUnselected?: boolean;
  showLineLabels?: boolean;
  onSelectLine?: (lineId: string) => void;
  heightMode?: "large" | "practice";
}

export const LearnSubwayMap = React.memo(function LearnSubwayMap({
  selectedLineId = null,
  highlightedLineIds,
  neutralHighlightId = null,
  guessLineId = null,
  interactive = true,
  dimUnselected = false,
  showLineLabels = true,
  onSelectLine,
  heightMode = "large",
}: LearnSubwayMapProps) {
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState<{ x: number; y: number }>({
    x: MAP_W / 2,
    y: MAP_H / 2,
  });
  const [hoveredLineId, setHoveredLineId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startCx: number;
    startCy: number;
    moved: boolean;
  } | null>(null);

  const clampCenter = useCallback((cx: number, cy: number, z: number) => {
    const vw = MAP_W / z;
    const vh = MAP_H / z;
    const minX = vw / 2;
    const maxX = MAP_W - vw / 2;
    const minY = vh / 2;
    const maxY = MAP_H - vh / 2;
    return {
      x: Math.max(minX, Math.min(maxX, cx)),
      y: Math.max(minY, Math.min(maxY, cy)),
    };
  }, []);

  const adjustZoom = useCallback(
    (delta: number) => {
      setZoom((prev) => {
        const next = Math.max(1, Math.min(6, Number((prev + delta).toFixed(2))));
        setCenter((c) => (next === 1 ? { x: MAP_W / 2, y: MAP_H / 2 } : clampCenter(c.x, c.y, next)));
        return next;
      });
    },
    [clampCenter]
  );

  const resetZoom = useCallback(() => {
    setZoom(1);
    setCenter({ x: MAP_W / 2, y: MAP_H / 2 });
  }, []);

  const viewBox = useMemo(() => {
    const w = MAP_W / zoom;
    const h = MAP_H / zoom;
    return {
      x: center.x - w / 2,
      y: center.y - h / 2,
      w,
      h,
    };
  }, [zoom, center]);

  const pinScale = 1 / Math.pow(zoom, 0.72);

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      if (!svgRef.current) return;
      e.preventDefault();
      const rect = svgRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const fracX = (e.clientX - rect.left) / rect.width;
      const fracY = (e.clientY - rect.top) / rect.height;
      const svgPtX = viewBox.x + fracX * viewBox.w;
      const svgPtY = viewBox.y + fracY * viewBox.h;
      const delta = e.deltaY < 0 ? 0.45 : -0.45;
      setZoom((prev) => {
        const next = Math.max(1, Math.min(6, Number((prev + delta).toFixed(2))));
        if (next === 1) {
          setCenter({ x: MAP_W / 2, y: MAP_H / 2 });
        } else {
          const nw = MAP_W / next;
          const nh = MAP_H / next;
          const ncx = svgPtX - (fracX - 0.5) * nw;
          const ncy = svgPtY - (fracY - 0.5) * nh;
          setCenter(clampCenter(ncx, ncy, next));
        }
        return next;
      });
    },
    [clampCenter, viewBox]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (zoom <= 1) return;
      dragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCx: center.x,
        startCy: center.y,
        moved: false,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [zoom, center]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag || !svgRef.current) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      const rect = svgRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const scaleX = viewBox.w / rect.width;
      const scaleY = viewBox.h / rect.height;
      setCenter(
        clampCenter(drag.startCx - dx * scaleX, drag.startCy - dy * scaleY, zoom)
      );
    },
    [clampCenter, viewBox.w, viewBox.h, zoom]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
  }, []);

  const highlightSet = useMemo(() => {
    const s = new Set<string>();
    if (highlightedLineIds) {
      for (const id of highlightedLineIds) s.add(id);
    }
    return s;
  }, [highlightedLineIds]);

  const hasAnyActive =
    Boolean(selectedLineId) ||
    Boolean(neutralHighlightId) ||
    highlightSet.size > 0;

  const isRevealingDiffGuess =
    Boolean(guessLineId) &&
    Boolean(selectedLineId) &&
    guessLineId !== selectedLineId;

  // Render unselected lines first, highlighted/selected/hovered lines last so active lines sit cleanly on top
  const orderedLines = useMemo(() => {
    const priority = (id: string) => {
      if (id === selectedLineId || highlightSet.has(id)) return 4;
      if (id === neutralHighlightId) return 3;
      if (id === guessLineId) return 2;
      if (interactive && id === hoveredLineId) return 1;
      return 0;
    };
    return [...SUBWAY_LINE_PATHS].sort((a, b) => priority(a.id) - priority(b.id));
  }, [selectedLineId, highlightSet, neutralHighlightId, guessLineId, hoveredLineId, interactive]);

  const hoveredLine = showLineLabels && hoveredLineId
    ? SUBWAY_LINE_PATHS.find((l) => l.id === hoveredLineId) || null
    : null;

  return (
    <div
      className={`learn-subway-viewport${heightMode === "practice" ? " is-practice" : ""}`}
    >
      <div className="learn-subway-zoom-controls" aria-label="Map zoom controls">
        <button
          type="button"
          className="geo-zoom-btn pressable"
          onClick={() => adjustZoom(0.75)}
          disabled={zoom >= 6}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn size={15} />
        </button>
        <button
          type="button"
          className="geo-zoom-btn pressable"
          onClick={() => adjustZoom(-0.75)}
          disabled={zoom <= 1}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut size={15} />
        </button>
        {zoom > 1 && (
          <button
            type="button"
            className="geo-zoom-btn pressable"
            onClick={resetZoom}
            title="Reset zoom"
            aria-label="Reset zoom"
          >
            <Maximize2 size={14} />
          </button>
        )}
      </div>

      {hoveredLine && interactive && (
        <div className="learn-subway-hover-pill" aria-hidden="true">
          <span
            className="learn-subway-hover-dot"
            style={{ background: hoveredLine.color }}
          />
          <strong>{hoveredLine.zh}</strong>
          <span>{hoveredLine.name}</span>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
        className={`learn-subway-svg${zoom > 1 ? " is-zoomed" : ""}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="img"
        aria-label="Interactive Beijing Subway Lines Map"
      >
        <rect x={0} y={0} width={MAP_W} height={MAP_H} className="geo-bj-bg" />
        <g style={{ pointerEvents: "none" }}>
          {SUBWAY_TILES.map((t) => (
            <image
              key={t.key}
              href={t.url}
              x={t.x}
              y={t.y}
              width={t.w}
              height={t.h}
              preserveAspectRatio="none"
            />
          ))}
          {SUBWAY_DISTRICT_PATHS.map((d) => (
            <path
              key={d.name}
              d={d.d}
              className="geo-bj-district-subtle"
              style={{ strokeWidth: 1 * pinScale }}
            />
          ))}
        </g>

        <g>
          {orderedLines.map((ln) => {
            const isSelected = ln.id === selectedLineId || highlightSet.has(ln.id);
            const isNeutral = !isSelected && ln.id === neutralHighlightId;
            const isGuess = ln.id === guessLineId;
            const isWrongGuess = isGuess && isRevealingDiffGuess;
            const isHover = interactive && ln.id === hoveredLineId;

            let strokeColor = "#334155";
            let strokeWidth = 4.2 * pinScale;
            let opacity = 0.88;
            let dashArray: string | undefined;

            if (isSelected) {
              strokeColor = ln.color;
              strokeWidth = 8.4 * pinScale;
              opacity = 1;
            } else if (isNeutral) {
              strokeColor = "#0071e3";
              strokeWidth = 8.4 * pinScale;
              opacity = 1;
            } else if (isWrongGuess) {
              strokeColor = "#ff453a";
              strokeWidth = 6.8 * pinScale;
              opacity = 0.96;
              dashArray = `${8 * pinScale} ${6 * pinScale}`;
            } else if (isGuess) {
              strokeColor = "#0071e3";
              strokeWidth = 7.8 * pinScale;
              opacity = 1;
            } else if (isHover) {
              strokeColor = "#0ea5e9";
              strokeWidth = 7.4 * pinScale;
              opacity = 1;
            } else if (dimUnselected && hasAnyActive) {
              opacity = 0.26;
            }

            const haloOpacity =
              dimUnselected &&
              hasAnyActive &&
              !isSelected &&
              !isNeutral &&
              !isGuess &&
              !isHover
                ? 0.24
                : 0.92;

            return (
              <g key={ln.id}>
                <path
                  d={ln.d}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={strokeWidth + 3.2 * pinScale}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity={haloOpacity}
                  style={{ pointerEvents: "none" }}
                />
                <path
                  d={ln.d}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity={opacity}
                  strokeDasharray={dashArray}
                  style={{
                    pointerEvents: "none",
                    transition: "stroke 110ms ease, stroke-width 110ms ease, stroke-opacity 110ms ease",
                  }}
                />
                {interactive && (
                  <path
                    d={ln.d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={18 * pinScale}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoveredLineId(ln.id)}
                    onMouseLeave={() =>
                      setHoveredLineId((prev) => (prev === ln.id ? null : prev))
                    }
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelectLine?.(ln.id);
                    }}
                  />
                )}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
});
