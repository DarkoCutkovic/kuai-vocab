import {
  ArrowDown,
  ArrowUp,
  Award,
  BookOpen,
  Check,
  Clock,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Flag,
  GripVertical,
  Link2,
  Loader2,
  LogOut,
  MapPin,
  Maximize2,
  Mic,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Target,
  Trophy,
  UserMinus,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { YouTubeGeoPlayer } from "./YouTubeGeoPlayer";
import {
  advanceGeoRoundApi,
  createGeoGameApi,
  getGeoGameStateApi,
  joinGeoGameApi,
  kickGeoPlayerApi,
  leaveGeoGameApi,
  listActiveGeoGamesApi,
  restartGeoGameApi,
  startGeoGameApi,
  submitGeoGuessApi,
  type ActiveGameRoomSummary,
  type GeoGameCategory,
  type GeoGameState,
} from "../api";
import type { AiSettings } from "../types";
import beijingMapRaw from "../data/beijingMap.json";
import beijingSubwayRaw from "../data/beijingSubway.json";
import chinaMapRaw from "../data/chinaMap.json";
import {
  playGlitchPartyFanfare,
  playWinnerRevealChime,
} from "../gameAudio";
import { recordGameResult } from "../supabaseSync";
import { useGameRoomRealtime } from "../useGameRoomRealtime";
import {
  GameEmoteStage,
  GameSocialPanel,
  GameVoiceBar,
} from "./GameSocialPanel";

interface GeoMapFeature {
  name: string;
  center: [number, number];
  polygons: Array<Array<[number, number]>>;
}

interface BeijingSubwayData {
  parks: Array<{ name: string; points: Array<[number, number]> }>;
  water: Array<{ name: string; type: "polygon" | "line"; points: Array<[number, number]> }>;
  ringRoads: Array<{ name: string; points: Array<[number, number]> }>;
  lines: Array<{
    id: string;
    name: string;
    zh: string;
    color: string;
    fact: string;
    points: Array<[number, number]>;
  }>;
}

const CHINA_FEATURES = (chinaMapRaw as { features: GeoMapFeature[] }).features;
const BEIJING_FEATURES = (beijingMapRaw as { features: GeoMapFeature[] }).features;
const BEIJING_SUBWAY = beijingSubwayRaw as unknown as BeijingSubwayData;
const BEIJING_SUBWAY_MAP = Object.fromEntries(
  BEIJING_SUBWAY.lines.map((l) => [l.id, l])
);

const MAP_W = 860;
const MAP_H = 660;
const PAD = 24;

type MapScope = "china" | "beijing" | "subway";

const MAP_BOUNDS: Record<
  MapScope,
  { lngMin: number; lngMax: number; latMin: number; latMax: number }
> = {
  china: { lngMin: 72.5, lngMax: 136.0, latMin: 17.5, latMax: 54.0 },
  // True 1:1 Mercator aspect ratio (812x612) so real CartoDB tiles have zero distortion
  beijing: { lngMin: 115.02, lngMax: 117.88, latMin: 39.42, latMax: 41.06 },
  subway: { lngMin: 115.87, lngMax: 116.97, latMin: 39.5, latMax: 40.14 },
};

interface MapTileRect {
  key: string;
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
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

type TileStyle = "roadmap" | "satellite";

function buildEsriTiles(
  scope: "beijing" | "subway",
  z: number,
  style: TileStyle
): MapTileRect[] {
  const b = MAP_BOUNDS[scope];
  const minX = lngToTileX(b.lngMin, z);
  const maxX = lngToTileX(b.lngMax, z);
  const minY = latToTileY(b.latMax, z);
  const maxY = latToTileY(b.latMin, z);
  const service =
    style === "satellite"
      ? "World_Imagery"
      : "Canvas/World_Light_Gray_Base";
  const tiles: MapTileRect[] = [];
  for (let tx = minX; tx <= maxX; tx++) {
    for (let ty = minY; ty <= maxY; ty++) {
      const lngL = tileXToLng(tx, z);
      const lngR = tileXToLng(tx + 1, z);
      const latT = tileYToLat(ty, z);
      const latB = tileYToLat(ty + 1, z);
      const p1 = projectLatLng(latT, lngL, scope);
      const p2 = projectLatLng(latB, lngR, scope);
      tiles.push({
        key: `${scope}-${style}-${z}-${tx}-${ty}`,
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/${z}/${ty}/${tx}`,
        x: p1.x,
        y: p1.y,
        w: p2.x - p1.x + 0.6,
        h: p2.y - p1.y + 0.6,
      });
    }
  }
  return tiles;
}

function mercY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

function projectLatLng(
  lat: number,
  lng: number,
  scope: MapScope = "china"
): { x: number; y: number } {
  const b = MAP_BOUNDS[scope];
  const mMin = mercY(b.latMin);
  const mMax = mercY(b.latMax);
  const x = PAD + ((lng - b.lngMin) / (b.lngMax - b.lngMin)) * (MAP_W - PAD * 2);
  const yNorm = (mMax - mercY(lat)) / (mMax - mMin);
  const y = PAD + yNorm * (MAP_H - PAD * 2);
  return { x, y };
}

function unprojectXY(
  x: number,
  y: number,
  scope: MapScope = "china"
): { lat: number; lng: number } {
  const b = MAP_BOUNDS[scope];
  const mMin = mercY(b.latMin);
  const mMax = mercY(b.latMax);
  const lng = b.lngMin + ((x - PAD) / (MAP_W - PAD * 2)) * (b.lngMax - b.lngMin);
  const yNorm = (y - PAD) / (MAP_H - PAD * 2);
  const my = mMax - yNorm * (mMax - mMin);
  const lat = ((2 * Math.atan(Math.exp(my)) - Math.PI / 2) * 180) / Math.PI;
  return {
    lat: Math.max(b.latMin, Math.min(b.latMax, Number(lat.toFixed(4)))),
    lng: Math.max(b.lngMin, Math.min(b.lngMax, Number(lng.toFixed(4)))),
  };
}

function buildFeaturePath(feature: GeoMapFeature, scope: MapScope): string {
  const segs: string[] = [];
  for (const ring of feature.polygons) {
    if (ring.length < 3) continue;
    const cmds = ring.map(([lng, lat], i) => {
      const { x, y } = projectLatLng(lat, lng, scope);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    });
    segs.push(cmds.join("") + "Z");
  }
  return segs.join(" ");
}

function buildPolylinePath(
  pts: Array<[number, number]>,
  scope: MapScope,
  closed = false
): string {
  if (pts.length < 2) return "";
  const d = pts
    .map(([lng, lat], i) => {
      const { x, y } = projectLatLng(lat, lng, scope);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join("");
  return closed ? d + "Z" : d;
}

const ROUND_PRESETS = [5, 10, 15, 20, 30];
const TIMER_PRESETS = [
  { value: 0, label: "Off" },
  { value: 15, label: "15s" },
  { value: 30, label: "30s" },
  { value: 60, label: "60s" },
  { value: 90, label: "90s" },
];
const CATEGORY_OPTIONS: Array<{
  value: GeoGameCategory;
  label: string;
  emoji: string;
  desc: string;
}> = [
  {
    value: "provinces",
    label: "Provinces",
    emoji: "🗺️",
    desc: "Drop a pin inside the Chinese province. 5,000 pts anywhere inside, border distance outside.",
  },
  {
    value: "cities",
    label: "Cities",
    emoji: "📍",
    desc: "Pin China's 100 biggest cities on the map. Closer to the city scores up to 5,000 pts.",
  },
  {
    value: "beijing_map",
    label: "Beijing Map",
    emoji: "🏯",
    desc: "Locate Beijing's 16 districts and 30 famous landmarks on a satellite map.",
  },
  {
    value: "beijing_subway",
    label: "Beijing Subway",
    emoji: "🚇",
    desc: "Identify Beijing's 16 subway lines by clicking the right colored line on the map.",
  },
  {
    value: "pin_the_dish",
    label: "Pin the Dish",
    emoji: "🍜",
    desc: "Given a famous regional Chinese dish, pin its home province on the China map.",
  },
  {
    value: "video_geoguess",
    label: "Street Video",
    emoji: "🎥",
    desc: "Watch a real 4K YouTube walking tour in China and pin where it was filmed on the map.",
  },
  {
    value: "history",
    label: "History",
    emoji: "📜",
    desc: "100 multiple-choice questions on Chinese dynasties, wars, and modern milestones.",
  },
  {
    value: "culture",
    label: "Culture",
    emoji: "🏮",
    desc: "100 questions on Chinese traditions, cuisine, festivals, martial arts, and literature.",
  },
  {
    value: "politics",
    label: "Politics",
    emoji: "🏛️",
    desc: "100 questions on Chinese governance, diplomacy, institutions, and modern policy.",
  },
  {
    value: "pop_culture",
    label: "Pop Culture",
    emoji: "🎬",
    desc: "100 questions on Mandopop, Chinese cinema, gaming, internet slang, and viral trends.",
  },
  {
    value: "vocab",
    label: "Vocab",
    emoji: "✍️",
    desc: "Translate English words into Chinese characters (汉字), judged hit-or-miss by AI.",
  },
  {
    value: "higher_lower",
    label: "Higher or Lower",
    emoji: "⚖️",
    desc: "4-step connected survival streak (10s each). Guess higher or lower — one miss ends your run.",
  },
  {
    value: "estimating",
    label: "Estimating",
    emoji: "📏",
    desc: "100 China & Mandarin number challenges on a slider. Closer to the exact number wins more pts.",
  },
  {
    value: "rank_it",
    label: "Rank It!",
    emoji: "📊",
    desc: "100 sorting challenges — arrange 4 items in the right order (1,250 pts per exact slot).",
  },
  {
    value: "double_or_nothing",
    label: "Double or Nothing",
    emoji: "🎲",
    desc: "Bet 500–5,000 pts before seeing the question. Right wins your bet; wrong loses it!",
  },
  {
    value: "real_or_bs",
    label: "Real or BS?",
    emoji: "🤯",
    desc: "4-step 10s survival streak: call out whether wild China statements are Real or Total BS.",
  },
];
const CATEGORY_LABEL_MAP: Record<GeoGameCategory, string> = {
  provinces: "Provinces",
  cities: "Cities",
  beijing_map: "Beijing Map",
  beijing_subway: "Beijing Subway",
  pin_the_dish: "Pin the Dish",
  video_geoguess: "Street Video",
  history: "History",
  culture: "Culture",
  politics: "Politics",
  pop_culture: "Pop Culture",
  vocab: "Vocab",
  higher_lower: "Higher or Lower",
  estimating: "Estimating",
  rank_it: "Rank It!",
  double_or_nothing: "Double or Nothing",
  real_or_bs: "Real or BS?",
};
const CHOICE_LETTERS = ["A", "B", "C", "D"];

const CONFETTI_PIECES = Array.from({ length: 44 }, (_, i) => ({
  id: i,
  left: ((i * 23) % 96) + 2,
  delay: (i % 9) * 0.08,
  duration: 2.1 + (i % 5) * 0.35,
  drift: ((i % 7) - 3) * 34,
  rotate: ((i % 2 === 0 ? 1 : -1) * (240 + (i % 5) * 90)),
  color: ["#ff375f", "#ffd60a", "#30d158", "#0a84ff", "#bf5af2", "#ff9f0a", "#64d2ff"][
    i % 7
  ],
  emoji: i % 5 === 0 ? ["🎉", "⚡", "🔥", "👑", "✨"][(i / 5) % 5] : null,
}));

const NAME_STORAGE_KEY = "kuai-vocab:geo-player-name";

interface ChinaGeoGameWorkspaceProps {
  aiSettings: AiSettings;
  initialRoomCode?: string | null;
  onClearInitialRoomCode?: () => void;
  onActiveSessionChange?: (
    info: { code: string; playerId: string; isHost: boolean; inMatch: boolean } | null
  ) => void;
}

export function ChinaGeoGameWorkspace({
  aiSettings,
  initialRoomCode = null,
  onClearInitialRoomCode,
  onActiveSessionChange,
}: ChinaGeoGameWorkspaceProps) {
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return window.localStorage.getItem(NAME_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [rounds, setRounds] = useState<number>(10);
  const [customRoundsInput, setCustomRoundsInput] = useState("");
  const [categories, setCategories] = useState<GeoGameCategory[]>([
    "provinces",
    "cities",
    "history",
    "culture",
  ]);
  const [categoryWeights, setCategoryWeights] = useState<
    Partial<Record<GeoGameCategory, number>>
  >({});
  const [showModeDetails, setShowModeDetails] = useState(false);
  const [vocabMaxHsk, setVocabMaxHsk] = useState<number>(4);
  const [timerSeconds, setTimerSeconds] = useState<number>(0);
  const [customTimerInput, setCustomTimerInput] = useState<string>("");
  const [joinCode, setJoinCode] = useState<string>(initialRoomCode || "");
  const [inviteOnlyMode, setInviteOnlyMode] = useState<boolean>(Boolean(initialRoomCode));
  const [chineseOnly, setChineseOnly] = useState<boolean>(false);

  const [sessionCode, setSessionCode] = useState<string | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [gameState, setGameState] = useState<GeoGameState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [browseOpen, setBrowseOpen] = useState(false);
  const [activeRooms, setActiveRooms] = useState<ActiveGameRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [dismissedKickMap, setDismissedKickMap] = useState<Record<string, number>>({});
  const [kickingId, setKickingId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const [partyOverlay, setPartyOverlay] = useState<{
    key: string;
    playerName: string;
    basePoints: number;
    boostedPoints: number;
    multiplier: number;
  } | null>(null);
  const lastGlitchKeyRef = useRef<string | null>(null);

  const realtime = useGameRoomRealtime(sessionCode, playerId, soundMuted);

  // Local draft guess (pin for map, choice index for trivia, Hanzi string for vocab, lineId for subway)
  const [draftPin, setDraftPin] = useState<{ lat: number; lng: number } | null>(null);
  const [draftChoice, setDraftChoice] = useState<number | null>(null);
  const [draftVocab, setDraftVocab] = useState<string>("");
  const [draftLineId, setDraftLineId] = useState<string | null>(null);
  const [hoveredLineId, setHoveredLineId] = useState<string | null>(null);
  const [submittingGuess, setSubmittingGuess] = useState(false);

  // Smooth local countdown synced to server seconds_remaining
  const [displaySeconds, setDisplaySeconds] = useState<number | null>(null);

  // Interactive SVG map zoom & pan state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const lastRoundRef = useRef<number>(0);
  const [chatToast, setChatToast] = useState<{
    id: string;
    fromName: string;
    fromColor: string;
    text: string;
    isPrivate: boolean;
  } | null>(null);
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const chatSeededRef = useRef(false);
  const chatToastTimerRef = useRef<number | null>(null);
  const recordedFinishKeyRef = useRef<string | null>(null);

  const chinaPaths = useMemo(
    () =>
      CHINA_FEATURES.map((f) => ({
        name: f.name,
        d: buildFeaturePath(f, "china"),
      })),
    []
  );

  const beijingPaths = useMemo(
    () =>
      BEIJING_FEATURES.map((f) => ({
        name: f.name,
        d: buildFeaturePath(f, "beijing"),
      })),
    []
  );

  const beijingTiles = useMemo(() => buildEsriTiles("beijing", 10, "satellite"), []);
  const subwayTiles = useMemo(() => buildEsriTiles("subway", 11, "roadmap"), []);

  const subwayGeom = useMemo(
    () => ({
      districts: BEIJING_FEATURES.map((f) => ({
        name: f.name,
        d: buildFeaturePath(f, "subway"),
      })),
      lines: BEIJING_SUBWAY.lines.map((ln) => ({
        ...ln,
        d: buildPolylinePath(ln.points, "subway", false),
      })),
    }),
    []
  );

  // Compute clamped SVG viewBox from zoom & pan
  const viewBox = useMemo(() => {
    const w = MAP_W / zoom;
    const h = MAP_H / zoom;
    const maxOffsetX = (MAP_W - w) / 2;
    const maxOffsetY = (MAP_H - h) / 2;
    const clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, pan.x));
    const clampedY = Math.max(-maxOffsetY, Math.min(maxOffsetY, pan.y));
    const x = (MAP_W - w) / 2 + clampedX;
    const y = (MAP_H - h) / 2 + clampedY;
    return { x, y, w, h };
  }, [zoom, pan]);

  useEffect(() => {
    if (initialRoomCode) {
      setJoinCode(initialRoomCode.toUpperCase());
      setInviteOnlyMode(true);
    }
  }, [initialRoomCode]);

  useEffect(() => {
    try {
      if (playerName.trim()) {
        window.localStorage.setItem(NAME_STORAGE_KEY, playerName.trim());
      }
    } catch {
      // ignore
    }
  }, [playerName]);

  // Reset local draft & map zoom whenever a new round starts
  useEffect(() => {
    if (!gameState) return;
    if (gameState.current_round !== lastRoundRef.current || gameState.phase !== "playing") {
      lastRoundRef.current = gameState.current_round;
      setDraftPin(null);
      setDraftChoice(null);
      setDraftVocab("");
      setDraftLineId(null);
      setHoveredLineId(null);
      if (gameState.phase === "playing") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    }
  }, [gameState?.current_round, gameState?.phase]);

  // Sync display countdown with server's seconds_remaining
  useEffect(() => {
    if (gameState?.phase === "playing" && gameState.seconds_remaining !== null) {
      setDisplaySeconds(gameState.seconds_remaining);
    } else {
      setDisplaySeconds(null);
    }
  }, [gameState?.seconds_remaining, gameState?.phase, gameState?.current_round]);

  useEffect(() => {
    if (displaySeconds === null || displaySeconds <= 0) return;
    const t = window.setTimeout(() => {
      setDisplaySeconds((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [displaySeconds]);

  // Trigger huge party animation for ALL players when the secret 5x comeback glitch hits on reveal!
  useEffect(() => {
    const ge = gameState?.round_results?.glitch_event;
    if (!ge || gameState?.phase !== "reveal") return;
    const key = `${gameState.code}-r${gameState.current_round}-${ge.player_id}`;
    if (lastGlitchKeyRef.current === key) return;
    lastGlitchKeyRef.current = key;
    setPartyOverlay({
      key,
      playerName: ge.player_name,
      basePoints: ge.base_points,
      boostedPoints: ge.boosted_points,
      multiplier: ge.multiplier,
    });
    if (!soundMuted) {
      playGlitchPartyFanfare();
    }
    const timer = window.setTimeout(() => {
      setPartyOverlay((cur) => (cur?.key === key ? null : cur));
    }, 4800);
    return () => window.clearTimeout(timer);
  }, [gameState?.phase, gameState?.current_round, gameState?.code, gameState?.round_results?.glitch_event, soundMuted]);

  // Briefly flash incoming chat messages from other players for ~1.8s
  useEffect(() => {
    const msgs = realtime.chatMessages;
    if (!sessionCode) {
      seenChatIdsRef.current.clear();
      chatSeededRef.current = false;
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
        chatToastTimerRef.current = null;
      }
      setChatToast(null);
      return;
    }
    if (!chatSeededRef.current) {
      msgs.forEach((m) => seenChatIdsRef.current.add(m.id));
      chatSeededRef.current = true;
      return;
    }
    const fresh = msgs.filter((m) => !seenChatIdsRef.current.has(m.id));
    if (fresh.length === 0) return;
    fresh.forEach((m) => seenChatIdsRef.current.add(m.id));
    const latestOther = [...fresh]
      .reverse()
      .find((m) => m.from_id !== playerId);
    if (!latestOther) return;
    setChatToast({
      id: latestOther.id,
      fromName: latestOther.from_name,
      fromColor: latestOther.from_color,
      text: latestOther.text,
      isPrivate: latestOther.is_private,
    });
    if (chatToastTimerRef.current !== null) {
      window.clearTimeout(chatToastTimerRef.current);
    }
    chatToastTimerRef.current = window.setTimeout(() => {
      setChatToast((cur) => (cur?.id === latestOther.id ? null : cur));
      chatToastTimerRef.current = null;
    }, 1800);
  }, [realtime.chatMessages, playerId, sessionCode]);

  useEffect(() => {
    return () => {
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
      }
    };
  }, []);

  // Record Play & Learn match stats once per finished game (auto-synced to Supabase if signed in)
  useEffect(() => {
    if (
      gameState?.phase !== "finished" ||
      !gameState.final_summary ||
      !playerId ||
      !sessionCode
    ) {
      return;
    }
    const finishKey = `${sessionCode}_${gameState.total_rounds}_${gameState.updated_at ?? ""}`;
    if (recordedFinishKeyRef.current === finishKey) return;
    const standings = gameState.final_summary.standings || [];
    const me = standings.find((s) => s.id === playerId);
    if (!me) return;
    recordedFinishKeyRef.current = finishKey;
    const won = standings.length > 0 && standings[0].id === playerId;
    recordGameResult(me.score, won);
  }, [gameState?.phase, gameState?.final_summary, gameState?.total_rounds, gameState?.updated_at, playerId, sessionCode]);

  // Report active match session to App shell
  useEffect(() => {
    if (!onActiveSessionChange) return;
    if (sessionCode && playerId && gameState) {
      onActiveSessionChange({
        code: sessionCode,
        playerId,
        isHost: gameState.host_id === playerId,
        inMatch: gameState.phase === "playing" || gameState.phase === "reveal",
      });
    } else {
      onActiveSessionChange(null);
    }
    return () => onActiveSessionChange(null);
  }, [sessionCode, playerId, gameState?.host_id, gameState?.phase, onActiveSessionChange]);

  // Sync polled chat messages, incoming emotes & earthquake events
  useEffect(() => {
    if (!gameState) return;
    realtime.syncFromPolledState(
      gameState.chat_messages,
      gameState.recent_emotes,
      gameState.recent_earthquakes
    );
  }, [
    gameState?.chat_messages,
    gameState?.recent_emotes,
    gameState?.recent_earthquakes,
    realtime.syncFromPolledState,
  ]);

  const lastUpdatedAtRef = useRef<number>(0);

  // Live multiplayer sync polling (1.2s interval) with stale-response guard
  useEffect(() => {
    if (!sessionCode || !playerId) {
      lastUpdatedAtRef.current = 0;
      return;
    }
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await getGeoGameStateApi(sessionCode, playerId);
        if (!active) return;
        if (next.you_were_kicked) {
          setSessionCode(null);
          setPlayerId(null);
          setGameState(null);
          setDraftPin(null);
          setDraftChoice(null);
          setZoom(1);
          setPan({ x: 0, y: 0 });
          syncUrlRoom(null);
          setError("You were removed from the room by the host.");
          return;
        }
        const ts = next.updated_at ?? 0;
        if (ts > 0 && ts < lastUpdatedAtRef.current) {
          return; // Ignore out-of-order stale poll response
        }
        if (ts > 0) lastUpdatedAtRef.current = ts;
        setGameState(next);
      } catch {
        // ignore transient network blips
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(poll, 1200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionCode, playerId]);

  const shareUrl = useMemo(() => {
    if (!sessionCode) return "";
    const url = new URL(window.location.href);
    url.searchParams.set("game", sessionCode);
    return url.toString();
  }, [sessionCode]);

  const syncUrlRoom = (code: string | null) => {
    try {
      const url = new URL(window.location.href);
      if (code) url.searchParams.set("game", code);
      else url.searchParams.delete("game");
      window.history.replaceState({}, "", url.toString());
    } catch {
      // ignore
    }
  };

  const effectiveRounds = useMemo(() => {
    const customNum = Number(customRoundsInput);
    if (customRoundsInput.trim() && Number.isFinite(customNum) && customNum > 0) {
      return Math.max(1, Math.min(100, Math.round(customNum)));
    }
    return rounds;
  }, [customRoundsInput, rounds]);

  const effectiveTimerSeconds = useMemo(() => {
    const customNum = Number(customTimerInput);
    if (customTimerInput.trim() && Number.isFinite(customNum) && customNum > 0) {
      return Math.max(5, Math.min(300, Math.round(customNum)));
    }
    return timerSeconds;
  }, [customTimerInput, timerSeconds]);

  // Live ongoing games count on landing screen (refreshes every 10s while not in a room)
  useEffect(() => {
    if (gameState) return;
    let mounted = true;
    const load = async () => {
      try {
        const res = await listActiveGeoGamesApi();
        if (mounted) setActiveRooms(res.sessions || []);
      } catch {
        // ignore
      }
    };
    void load();
    const timer = window.setInterval(load, 10000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [gameState]);

  const toggleCategory = (cat: GeoGameCategory) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const cycleCategoryWeight = (cat: GeoGameCategory) => {
    setCategoryWeights((prev) => {
      const cur = prev[cat] ?? 1;
      const next = cur >= 3 ? 1 : cur + 1;
      return { ...prev, [cat]: next };
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await createGeoGameApi(
        playerName.trim() || "Host",
        effectiveRounds,
        categories,
        effectiveTimerSeconds,
        vocabMaxHsk,
        aiSettings,
        categoryWeights
      );
      setSessionCode(res.code);
      setPlayerId(res.player_id);
      setGameState(res.state);
      syncUrlRoom(res.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create session.");
    } finally {
      setBusy(false);
    }
  };

  const joinRoomByCode = async (rawCode: string) => {
    const cleanCode = rawCode.trim().toUpperCase();
    if (!cleanCode || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await joinGeoGameApi(cleanCode, playerName.trim() || "Player");
      setSessionCode(res.code);
      setPlayerId(res.player_id);
      setGameState(res.state);
      setBrowseOpen(false);
      syncUrlRoom(res.code);
      onClearInitialRoomCode?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join session.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    await joinRoomByCode(joinCode);
  };

  const refreshActiveRooms = async () => {
    setLoadingRooms(true);
    try {
      const res = await listActiveGeoGamesApi();
      setActiveRooms(res.sessions || []);
    } catch {
      // ignore
    } finally {
      setLoadingRooms(false);
    }
  };

  const openBrowseRooms = () => {
    setBrowseOpen(true);
    void refreshActiveRooms();
  };

  const handleKickPlayer = async (targetId: string) => {
    if (!sessionCode || !playerId || kickingId) return;
    setKickingId(targetId);
    setError("");
    try {
      const next = await kickGeoPlayerApi(sessionCode, playerId, targetId);
      setGameState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not kick player.");
    } finally {
      setKickingId(null);
    }
  };

  const handleCopyInvite = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleStart = async () => {
    if (!sessionCode || !playerId || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await startGeoGameApi(sessionCode, playerId);
      setGameState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start game.");
    } finally {
      setBusy(false);
    }
  };

  // Zoom controls (1x .. 8x)
  const adjustZoom = (delta: number) => {
    setZoom((prev) => {
      const next = Math.max(1, Math.min(8, Number((prev + delta).toFixed(2))));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const resetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Pointer drag-to-pan (when zoomed) + two-finger pinch-to-zoom (touch) + click-to-drop-pin
  const handleMapPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;

    if (e.pointerType === "touch") {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2) {
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchRef.current = { startDist: Math.max(10, dist), startZoom: zoom };
        dragRef.current = null; // Cancel single-finger tap/drag during pinch
        return;
      }
    }

    // Only capture pointer when zoomed in for panning so child SVG elements (like subway lines) still receive clicks!
    if (zoom > 1) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer already released
      }
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      moved: false,
    };
  };

  const handleMapPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch" && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2 && pinchRef.current) {
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const ratio = dist / pinchRef.current.startDist;
        const nextZoom = Math.max(
          1,
          Math.min(8, Number((pinchRef.current.startZoom * ratio).toFixed(2)))
        );
        setZoom(nextZoom);
        if (nextZoom <= 1) setPan({ x: 0, y: 0 });
        return;
      }
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    const threshold = e.pointerType === "touch" ? 12 : 7;
    if (!drag.moved && Math.hypot(dx, dy) > threshold) {
      drag.moved = true;
    }
    if (drag.moved && zoom > 1 && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const scaleX = viewBox.w / rect.width;
      const scaleY = viewBox.h / rect.height;
      const maxOffsetX = (MAP_W - viewBox.w) / 2;
      const maxOffsetY = (MAP_H - viewBox.h) / 2;
      setPan({
        x: Math.max(-maxOffsetX, Math.min(maxOffsetX, drag.startPanX - dx * scaleX)),
        y: Math.max(-maxOffsetY, Math.min(maxOffsetY, drag.startPanY - dy * scaleY)),
      });
    }
  };

  const releaseTouchPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") {
      touchPointersRef.current.delete(e.pointerId);
      if (touchPointersRef.current.size < 2) {
        pinchRef.current = null;
      }
    }
  };

  const handleMapPointerUp = (
    e: React.PointerEvent<SVGSVGElement>,
    scope: MapScope
  ) => {
    const wasPinching = pinchRef.current !== null;
    releaseTouchPointer(e);
    const drag = dragRef.current;
    dragRef.current = null;
    if (wasPinching || drag?.moved) return; // Was a pinch or pan drag, not a pin tap

    if (!gameState || gameState.phase !== "playing" || gameState.my_guess) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const mapX = viewBox.x + ((e.clientX - rect.left) / rect.width) * viewBox.w;
    const mapY = viewBox.y + ((e.clientY - rect.top) / rect.height) * viewBox.h;
    setDraftPin(unprojectXY(mapX, mapY, scope));
  };

  const handleLockSubwayGuess = useCallback(async () => {
    if (!sessionCode || !playerId || !draftLineId || submittingGuess) return;
    setSubmittingGuess(true);
    setError("");
    try {
      const next = await submitGeoGuessApi(sessionCode, playerId, {
        lineId: draftLineId,
      });
      setGameState(next);
      setDraftLineId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit subway line.");
    } finally {
      setSubmittingGuess(false);
    }
  }, [sessionCode, playerId, draftLineId, submittingGuess]);

  const handleLockMapGuess = useCallback(async () => {
    if (!sessionCode || !playerId || !draftPin || submittingGuess) return;
    setSubmittingGuess(true);
    setError("");
    try {
      const next = await submitGeoGuessApi(sessionCode, playerId, {
        lat: draftPin.lat,
        lng: draftPin.lng,
      });
      setGameState(next);
      setDraftPin(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit guess.");
    } finally {
      setSubmittingGuess(false);
    }
  }, [sessionCode, playerId, draftPin, submittingGuess]);

  const handleLockTriviaGuess = useCallback(async () => {
    if (!sessionCode || !playerId || draftChoice === null || submittingGuess) return;
    setSubmittingGuess(true);
    setError("");
    try {
      const next = await submitGeoGuessApi(sessionCode, playerId, {
        choiceIndex: draftChoice,
      });
      setGameState(next);
      setDraftChoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit answer.");
    } finally {
      setSubmittingGuess(false);
    }
  }, [sessionCode, playerId, draftChoice, submittingGuess]);

  const handleLockVocabGuess = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!sessionCode || !playerId || !draftVocab.trim() || submittingGuess) return;
      setSubmittingGuess(true);
      setError("");
      try {
        const next = await submitGeoGuessApi(sessionCode, playerId, {
          textAnswer: draftVocab.trim(),
        });
        setGameState(next);
        setDraftVocab("");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not submit answer.");
      } finally {
        setSubmittingGuess(false);
      }
    },
    [sessionCode, playerId, draftVocab, submittingGuess]
  );

  const handleAdvance = async () => {
    if (!sessionCode || !playerId || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await advanceGeoRoundApi(sessionCode, playerId);
      setGameState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not advance round.");
    } finally {
      setBusy(false);
    }
  };

  const handleRestart = async () => {
    if (!sessionCode || !playerId || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await restartGeoGameApi(sessionCode, playerId);
      setGameState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not restart game.");
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = () => {
    if (sessionCode && playerId) {
      void leaveGeoGameApi(sessionCode, playerId).catch(() => {});
    }
    setSessionCode(null);
    setPlayerId(null);
    setGameState(null);
    setDraftPin(null);
    setDraftChoice(null);
    setDismissedKickMap({});
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setError("");
    syncUrlRoom(null);
  };

  const isHost = Boolean(gameState && playerId && gameState.host_id === playerId);
  const myPlayer = gameState?.players.find((p) => p.id === playerId) || null;
  const activePin =
    gameState?.my_guess?.lat !== undefined && gameState?.my_guess?.lng !== undefined
      ? { lat: gameState.my_guess.lat, lng: gameState.my_guess.lng }
      : draftPin;

  // -------------------------------------------------------------------------
  // VIEW 1: Landing (Create or Join Session)
  // -------------------------------------------------------------------------
  if (!gameState) {
    // Invited via shareable link -> show ONLY a clean, focused Join card
    if (inviteOnlyMode && joinCode.trim()) {
      return (
        <div className="geo-workspace">
          <form
            className="geo-panel-card"
            style={{ maxWidth: 440, width: "100%", margin: "2rem auto 0" }}
            onSubmit={handleJoin}
          >
            <div className="geo-panel-head">
              <Link2 size={18} style={{ color: "var(--accent)" }} />
              <h2>Join Room {joinCode.trim().toUpperCase()}</h2>
            </div>

            {error && <div className="grammar-error-box">{error}</div>}

            <label className="conv-field-label">
              <span>Your Name</span>
              <input
                type="text"
                className="field-input-sm"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="Enter your name…"
                maxLength={24}
                autoFocus
              />
            </label>

            <button
              type="submit"
              className="practice-hero-btn pressable"
              disabled={busy}
            >
              {busy ? <Loader2 size={16} className="spin" /> : <Users size={16} />}
              <span>Join Game</span>
            </button>

            <button
              type="button"
              className="deck-reset-btn pressable"
              style={{ alignSelf: "center" }}
              onClick={() => {
                setInviteOnlyMode(false);
                setJoinCode("");
                syncUrlRoom(null);
                onClearInitialRoomCode?.();
              }}
            >
              Or create a new room instead
            </button>
          </form>
        </div>
      );
    }

    return (
      <div className="geo-workspace">
        <div className="geo-hero">
          <h1 className="hero-title">Play &amp; Learn with Friends</h1>
          <p className="hero-subtitle">
            Pin Chinese cities, provinces, and Beijing landmarks, identify subway lines,
            or battle over Chinese history, culture, politics, pop culture &amp; vocab.
          </p>
        </div>

        {error && <div className="grammar-error-box">{error}</div>}

        <div className="geo-landing-grid">
          {/* Create Session Card */}
          <form className="geo-panel-card" onSubmit={handleCreate}>
            <div className="geo-panel-head">
              <MapPin size={18} style={{ color: "var(--accent)" }} />
              <h2>Create a Session</h2>
            </div>

            <label className="conv-field-label">
              <span>Your Name</span>
              <input
                type="text"
                className="field-input-sm"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="e.g. Darko"
                maxLength={24}
              />
            </label>

            <div className="conv-field-label">
              <span>Rounds</span>
              <div className="geo-pill-row">
                {ROUND_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`geo-choice-pill pressable${
                      !customRoundsInput && rounds === n ? " active" : ""
                    }`}
                    onClick={() => {
                      setRounds(n);
                      setCustomRoundsInput("");
                    }}
                  >
                    {n}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={100}
                  className="geo-timer-custom-input"
                  value={customRoundsInput}
                  onChange={(e) => setCustomRoundsInput(e.target.value)}
                  placeholder="Custom"
                  aria-label="Custom number of rounds"
                />
              </div>
            </div>

            <div className="conv-field-label">
              <div className="geo-modes-header-row">
                <span>
                  Game Modes ({categories.length}/{CATEGORY_OPTIONS.length})
                </span>
                <div className="geo-modes-presets">
                  <button
                    type="button"
                    className="geo-preset-chip pressable"
                    onClick={() =>
                      setCategories(
                        categories.length === CATEGORY_OPTIONS.length
                          ? []
                          : CATEGORY_OPTIONS.map((c) => c.value)
                      )
                    }
                  >
                    {categories.length === CATEGORY_OPTIONS.length
                      ? "Unselect All"
                      : "Select All"}
                  </button>
                  {categories.length > 0 &&
                    categories.length < CATEGORY_OPTIONS.length && (
                      <button
                        type="button"
                        className="geo-preset-chip pressable"
                        onClick={() => setCategories([])}
                      >
                        Unselect All
                      </button>
                    )}
                  <button
                    type="button"
                    className={`geo-preset-chip pressable${
                      showModeDetails ? " is-open" : ""
                    }`}
                    onClick={() => setShowModeDetails((v) => !v)}
                  >
                    {showModeDetails ? "Hide Options" : "Options"}
                  </button>
                </div>
              </div>

              {showModeDetails && (
                <span className="geo-modes-hint">
                  Tap <strong>1×</strong> on any active mode to boost how often it
                  appears (<strong>2×</strong> or <strong>3×</strong>)
                </span>
              )}

              <div className="geo-mode-uniform-grid">
                {CATEGORY_OPTIONS.map((c) => {
                  const active = categories.includes(c.value);
                  const wt = categoryWeights[c.value] ?? 1;
                  return (
                    <div
                      key={c.value}
                      className={`geo-mode-cell${active ? " active" : ""}`}
                    >
                      <button
                        type="button"
                        className="geo-mode-cell-btn pressable"
                        onClick={() => toggleCategory(c.value)}
                        aria-pressed={active}
                        title={c.desc}
                      >
                        <span className="geo-cat-emoji">{c.emoji}</span>
                        <span className="geo-mode-cell-label">{c.label}</span>
                      </button>
                      {showModeDetails && active && (
                        <button
                          type="button"
                          className={`geo-cat-weight-btn pressable${
                            wt === 2 ? " is-w2" : wt >= 3 ? " is-w3" : ""
                          }`}
                          onClick={() => cycleCategoryWeight(c.value)}
                          title={`Weight: ${wt}× (click to boost)`}
                          aria-label={`Change ${c.label} weight, currently ${wt}x`}
                        >
                          {wt}×
                        </button>
                      )}
                      <div className="geo-mode-tooltip" role="tooltip">
                        {c.desc}
                      </div>
                    </div>
                  );
                })}
              </div>
              {categories.includes("vocab") && (
                <div className="conv-field-label" style={{ marginTop: "0.45rem" }}>
                  <span>Vocab Difficulty (Up to HSK Level)</span>
                  <div className="geo-pill-row">
                    {[1, 2, 3, 4, 5, 6].map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={`geo-choice-pill pressable${
                          vocabMaxHsk === lvl ? " active" : ""
                        }`}
                        onClick={() => setVocabMaxHsk(lvl)}
                      >
                        HSK 1–{lvl}
                      </button>
                    ))}
                  </div>
                  {!aiSettings.apiKey.trim() && (
                    <span className="geo-hint-note">
                      Tip: Add an AI key in Settings for smart synonym judging (dictionary
                      fallback is active without one).
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="conv-field-label">
              <span>Round Timer (optional)</span>
              <div className="geo-pill-row">
                {TIMER_PRESETS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    className={`geo-choice-pill pressable${
                      !customTimerInput && timerSeconds === t.value ? " active" : ""
                    }`}
                    onClick={() => {
                      setTimerSeconds(t.value);
                      setCustomTimerInput("");
                    }}
                  >
                    {t.label}
                  </button>
                ))}
                <input
                  type="number"
                  min={5}
                  max={300}
                  className="geo-timer-custom-input"
                  value={customTimerInput}
                  onChange={(e) => setCustomTimerInput(e.target.value)}
                  placeholder="Custom s"
                  aria-label="Custom seconds per round"
                />
              </div>
            </div>

            <button
              type="submit"
              className="practice-hero-btn pressable"
              disabled={busy || categories.length === 0}
              style={{ marginTop: "0.3rem" }}
            >
              {busy ? (
                <Loader2 size={16} className="spin" />
              ) : (
                <Play size={16} strokeWidth={2.4} />
              )}
              <span>Create Game Room</span>
            </button>
          </form>

          {/* Right Column: Prominent Ongoing Games Banner ABOVE Join a Friend */}
          <div className="geo-join-column">
            <button
              type="button"
              className={`geo-live-banner pressable${
                activeRooms.length > 0 ? " has-live" : ""
              }`}
              onClick={openBrowseRooms}
              disabled={busy}
            >
              <div className="geo-live-banner-left">
                <span
                  className={`geo-live-dot${
                    activeRooms.length > 0 ? " is-pulsing" : ""
                  }`}
                />
                <div className="geo-live-copy">
                  <strong>
                    {activeRooms.length === 0
                      ? "No Ongoing Games"
                      : activeRooms.length === 1
                      ? "1 Ongoing Game Live"
                      : `${activeRooms.length} Ongoing Games Live`}
                  </strong>
                  <span>
                    {activeRooms.length > 0
                      ? "Tap to browse & join without a room code"
                      : "Tap to refresh or create a room on the left"}
                  </span>
                </div>
              </div>
              <span className="geo-live-cta">
                <Radio size={14} />
                <span>Browse</span>
              </span>
            </button>

            <form className="geo-panel-card" onSubmit={handleJoin}>
              <div className="geo-panel-head">
                <Link2 size={18} style={{ color: "var(--accent)" }} />
                <h2>Join by Code</h2>
              </div>

              <label className="conv-field-label">
                <span>Your Name</span>
                <input
                  type="text"
                  className="field-input-sm"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="e.g. Alex"
                  maxLength={24}
                />
              </label>

              <label className="conv-field-label">
                <span>Room Code</span>
                <input
                  type="text"
                  className="field-input-sm geo-code-input"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="6-LETTER CODE"
                  maxLength={8}
                />
              </label>

              <button
                type="submit"
                className="deck-save-btn pressable"
                disabled={!joinCode.trim() || busy}
                style={{ height: 44, marginTop: "auto", justifyContent: "center" }}
              >
                {busy ? <Loader2 size={15} className="spin" /> : <Users size={15} />}
                <span>Join Room</span>
              </button>
            </form>
          </div>
        </div>

        {/* Browse Ongoing Games Modal */}
        <AnimatePresence>
          {browseOpen && (
            <motion.div
              className="geo-browse-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setBrowseOpen(false)}
            >
              <motion.div
                className="geo-browse-modal"
                initial={{ opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="geo-browse-head">
                  <div className="geo-panel-head">
                    <Radio size={17} style={{ color: "var(--accent)" }} />
                    <h2>Ongoing Games</h2>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                    <button
                      type="button"
                      className="practice-tool-btn pressable"
                      onClick={() => void refreshActiveRooms()}
                      disabled={loadingRooms}
                    >
                      <RefreshCw size={13} className={loadingRooms ? "spin" : ""} />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn pressable"
                      onClick={() => setBrowseOpen(false)}
                      aria-label="Close"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                <label className="conv-field-label" style={{ marginBottom: "0.75rem" }}>
                  <span>Your Name (re-enter your old name to reclaim your score)</span>
                  <input
                    type="text"
                    className="field-input-sm"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="e.g. Alex"
                    maxLength={24}
                  />
                </label>

                {error && (
                  <div className="grammar-error-box" style={{ marginBottom: "0.7rem" }}>
                    {error}
                  </div>
                )}

                {loadingRooms && activeRooms.length === 0 ? (
                  <div className="geo-browse-empty">
                    <Loader2 size={18} className="spin" />
                    <span>Scanning active rooms…</span>
                  </div>
                ) : activeRooms.length === 0 ? (
                  <div className="geo-browse-empty">
                    <span>No ongoing games right now. Create a room and invite friends!</span>
                  </div>
                ) : (
                  <div className="geo-room-list">
                    {activeRooms.map((rm) => (
                      <div key={rm.code} className="geo-room-item">
                        <div className="geo-room-info">
                          <div className="geo-room-title-row">
                            <strong>{rm.host_name}&apos;s Room</strong>
                            <span
                              className={`geo-room-status ${
                                rm.phase === "lobby" ? "is-lobby" : "is-live"
                              }`}
                            >
                              {rm.phase === "lobby"
                                ? "In Lobby"
                                : `Round ${rm.current_round}/${rm.total_rounds}`}
                            </span>
                            <code className="geo-room-code">{rm.code}</code>
                          </div>
                          <div className="geo-room-meta">
                            <span>
                              {rm.player_count}{" "}
                              {rm.player_count === 1 ? "player" : "players"}
                              {rm.player_names.length > 0
                                ? ` · ${rm.player_names.join(", ")}`
                                : ""}
                            </span>
                          </div>
                          <div className="geo-room-cats">
                            {rm.categories.slice(0, 5).map((c) => (
                              <span key={c} className="geo-room-cat-chip">
                                {CATEGORY_LABEL_MAP[c] || c}
                              </span>
                            ))}
                            {rm.categories.length > 5 && (
                              <span className="geo-room-cat-chip">
                                +{rm.categories.length - 5}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="deck-save-btn pressable"
                          disabled={busy}
                          onClick={() => void joinRoomByCode(rm.code)}
                        >
                          {busy ? (
                            <Loader2 size={14} className="spin" />
                          ) : (
                            <Play size={14} />
                          )}
                          <span>Join</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // VIEW 2: Lobby
  // -------------------------------------------------------------------------
  if (gameState.phase === "lobby") {
    return (
      <div className="geo-workspace">
        <div className="geo-lobby-card">
          <div className="geo-lobby-top">
            <div>
              <div className="geo-pill-row">
                <span className="hsk-level-pill small">
                  {gameState.total_rounds} rounds
                </span>
                {(gameState.categories || []).map((c) => (
                  <span key={c} className="geo-type-pill">
                    {CATEGORY_LABEL_MAP[c] || c}
                  </span>
                ))}
                {gameState.timer_seconds > 0 && (
                  <span className="geo-type-pill">
                    {gameState.timer_seconds}s / round
                  </span>
                )}
              </div>
              <h1 className="hero-title" style={{ marginTop: "0.45rem" }}>
                Room {gameState.code}
              </h1>
            </div>
            <div className="geo-hud-right">
              <GameVoiceBar
                voiceEnabled={realtime.voiceEnabled}
                micMuted={realtime.micMuted}
                voiceCount={realtime.voicePeers.length}
                soundMuted={soundMuted}
                onToggleVoice={() => void realtime.toggleVoiceChat()}
                onToggleMicMute={realtime.toggleMicMute}
                onToggleSoundMuted={() => setSoundMuted((v) => !v)}
              />
              <button
                type="button"
                className="practice-tool-btn pressable"
                onClick={handleLeave}
              >
                <LogOut size={14} />
                <span>Leave</span>
              </button>
            </div>
          </div>

          <div className="geo-invite-box">
            <div className="geo-invite-left">
              <span className="discover-section-label">Shareable Invite Link</span>
              <code className="geo-invite-url">{shareUrl}</code>
            </div>
            <button
              type="button"
              className="deck-save-btn pressable"
              onClick={() => void handleCopyInvite()}
            >
              {copiedLink ? <Check size={14} strokeWidth={2.5} /> : <Copy size={14} />}
              <span>{copiedLink ? "Copied!" : "Copy Link"}</span>
            </button>
          </div>

          <div className="geo-roster-section">
            <span className="discover-section-label">
              Players ({gameState.players.length})
            </span>
            <div className="geo-roster-list">
              {gameState.players.map((p) => (
                <div key={p.id} className="geo-player-chip">
                  <span className="geo-player-dot" style={{ background: p.color }} />
                  <span className="geo-player-name">{p.name}</span>
                  {realtime.voicePeers.includes(p.id) && (
                    <Mic size={12} style={{ color: "var(--green)" }} />
                  )}
                  {p.is_host && <Crown size={13} style={{ color: "#f59e0b" }} />}
                </div>
              ))}
            </div>
          </div>

          {error && <div className="grammar-error-box">{error}</div>}

          <div className="geo-lobby-footer">
            {isHost ? (
              <button
                type="button"
                className="practice-hero-btn pressable"
                onClick={() => void handleStart()}
                disabled={busy}
              >
                {busy ? <Loader2 size={16} className="spin" /> : <Play size={16} />}
                <span>
                  Start Game ({gameState.players.length}{" "}
                  {gameState.players.length === 1 ? "player" : "players"})
                </span>
              </button>
            ) : (
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>Waiting for host to start the game…</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // VIEW 3: Final Evaluation & Podium
  // -------------------------------------------------------------------------
  if (gameState.phase === "finished" && gameState.final_summary) {
    const { standings, max_possible_score, total_rounds } = gameState.final_summary;

    return (
      <div className="geo-workspace">
        <GameEmoteStage emotes={realtime.activeEmotes} myPlayerId={playerId} />

      {/* Brief Incoming Chat Notification (~1.8s) */}
      <div className="geo-roast-stage">
        <AnimatePresence>
          {chatToast && (
            <motion.div
              key={chatToast.id}
              className="geo-chat-toast"
              initial={{ opacity: 0, y: -16, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              onClick={() => setChatToast(null)}
              role="status"
              aria-live="polite"
            >
              <span
                className="geo-player-dot"
                style={{ background: chatToast.fromColor }}
              />
              <strong className="geo-chat-toast-name">
                {chatToast.fromName}
                {chatToast.isPrivate ? " (whisper)" : ""}:
              </strong>
              <span className="geo-chat-toast-text">{chatToast.text}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
        <FinishedLeaderboardCard
          standings={standings}
          maxPossibleScore={max_possible_score}
          totalRounds={total_rounds}
          playerId={playerId}
          isHost={isHost}
          busy={busy}
          soundMuted={soundMuted}
          onRestart={() => void handleRestart()}
          onLeave={handleLeave}
        />

        <div style={{ maxWidth: 680, width: "100%", margin: "0 auto" }}>
          <GameSocialPanel
            players={gameState.players}
            myPlayerId={playerId}
            chatMessages={realtime.chatMessages}
            voiceError={realtime.voiceError}
            onSendChat={realtime.sendChat}
            onSendEmote={realtime.sendEmote}
          />
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // VIEW 4: Active Playing & Round Reveal (Map OR Trivia)
  // -------------------------------------------------------------------------
  const prompt = gameState.current_prompt;
  const reveal = gameState.round_results;
  const isTrivia = prompt?.type === "trivia";
  const isVocab = prompt?.type === "vocab";
  const isHigherLower = prompt?.type === "higher_lower";
  const isEstimating = prompt?.type === "estimating";
  const isRankIt = prompt?.type === "rank_it";
  const isDoubleOrNothing = prompt?.type === "double_or_nothing";
  const isRealOrBs = prompt?.type === "real_or_bs";
  const isSubway = prompt?.type === "beijing_subway";
  const isBeijingMap =
    prompt?.type === "beijing_district" || prompt?.type === "beijing_site";
  const isVideoGeoguess = prompt?.type === "video_geoguess";
  const isMapRound =
    !isTrivia &&
    !isVocab &&
    !isSubway &&
    !isHigherLower &&
    !isEstimating &&
    !isRankIt &&
    !isDoubleOrNothing &&
    !isRealOrBs;
  const activeScope: MapScope = isBeijingMap ? "beijing" : "china";
  const activeRegionPaths = isBeijingMap ? beijingPaths : chinaPaths;
  const targetPt =
    reveal?.target !== undefined
      ? projectLatLng(reveal.target.lat, reveal.target.lng, activeScope)
      : null;
  const activePinPt = activePin
    ? projectLatLng(activePin.lat, activePin.lng, activeScope)
    : null;
  const pinScale = 1 / Math.sqrt(zoom);

  return (
    <div
      className={`geo-play-shell${realtime.activeEarthquake ? " geo-quake-shake" : ""}`}
    >
      <GameEmoteStage emotes={realtime.activeEmotes} myPlayerId={playerId} />

      {/* Brief Incoming Chat Notification (~1.8s) */}
      <div className="geo-roast-stage">
        <AnimatePresence>
          {chatToast && (
            <motion.div
              key={chatToast.id}
              className="geo-chat-toast"
              initial={{ opacity: 0, y: -16, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              onClick={() => setChatToast(null)}
              role="status"
              aria-live="polite"
            >
              <span
                className="geo-player-dot"
                style={{ background: chatToast.fromColor }}
              />
              <strong className="geo-chat-toast-name">
                {chatToast.fromName}
                {chatToast.isPrivate ? " (whisper)" : ""}:
              </strong>
              <span className="geo-chat-toast-text">{chatToast.text}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Dramatic Earthquake Overlay for ALL players */}
      <AnimatePresence>
        {realtime.activeEarthquake && (
          <motion.div
            key={realtime.activeEarthquake.id}
            className="geo-quake-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={realtime.dismissEarthquake}
          >
            <motion.div
              className="geo-quake-card"
              initial={{ scale: 0.55, rotate: -5, y: 20 }}
              animate={{
                scale: 1,
                rotate: [0, -3, 3, -2, 2, 0],
                y: 0,
              }}
              exit={{ scale: 0.85, opacity: 0 }}
              transition={{ duration: 0.55 }}
            >
              {(() => {
                const eq = realtime.activeEarthquake;
                const emoji = eq.emoji || "🌋";
                const eyebrow = eq.eyebrow || "SEISMIC EVENT · ALERT";
                const title = eq.title || "EARTHQUAKE!";
                const affected =
                  eq.affected_count ?? Math.max(0, gameState.players.length - 1);
                return (
                  <>
                    <div className="geo-quake-eyebrow">
                      {emoji} {eyebrow} {emoji}
                    </div>
                    <div className="geo-quake-title">{title}</div>
                    {eq.reason && (
                      <div className="geo-quake-reason">{eq.reason}</div>
                    )}
                    <div className="geo-quake-sub">
                      <strong>{affected}</strong>{" "}
                      {affected === 1 ? "player loses" : "players lose"}{" "}
                      <strong>{eq.penalty.toLocaleString()} points!</strong>
                    </div>
                  </>
                );
              })()}
              <div className="geo-quake-pill">
                -{realtime.activeEarthquake.penalty.toLocaleString()} PTS 🎺
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Huge Full-Screen 5x Glitch Party Celebration (shown to ALL players on reveal) */}
      <AnimatePresence>
        {partyOverlay && (
          <motion.div
            key={partyOverlay.key}
            className="geo-glitch-party-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={() => setPartyOverlay(null)}
          >
            <div className="geo-confetti-layer" aria-hidden="true">
              {CONFETTI_PIECES.map((c) => (
                <motion.span
                  key={c.id}
                  className={c.emoji ? "geo-confetti-emoji" : "geo-confetti-ribbon"}
                  style={{
                    left: `${c.left}%`,
                    background: c.emoji ? "transparent" : c.color,
                  }}
                  initial={{ y: -40, x: 0, rotate: 0, opacity: 1 }}
                  animate={{
                    y: "105vh",
                    x: c.drift,
                    rotate: c.rotate,
                    opacity: [1, 1, 0.9, 0],
                  }}
                  transition={{
                    duration: c.duration,
                    delay: c.delay,
                    ease: "easeIn",
                  }}
                >
                  {c.emoji || ""}
                </motion.span>
              ))}
            </div>

            <motion.div
              className="geo-glitch-party-card"
              initial={{ scale: 0.45, rotate: -6, y: 24 }}
              animate={{ scale: 1, rotate: 0, y: 0 }}
              exit={{ scale: 0.85, opacity: 0 }}
              transition={{ type: "spring", bounce: 0.42, duration: 0.55 }}
            >
              <div className="geo-glitch-eyebrow">🏆 PERFECT ANSWER REWARD 🏆</div>
              <div className="geo-glitch-big-mult">5× POINTS!</div>
              <div className="geo-glitch-sub">
                <strong>{partyOverlay.playerName}</strong> nailed it solo!
              </div>
              <div className="geo-glitch-score-burst">
                <span className="geo-glitch-old">
                  +{partyOverlay.basePoints.toLocaleString()}
                </span>
                <span>→</span>
                <span className="geo-glitch-new">
                  +{partyOverlay.boostedPoints.toLocaleString()} PTS 🎉
                </span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top HUD */}
      <div className="geo-hud">
        <div className="geo-hud-left">
          <span className="hsk-level-pill small">
            Round {prompt?.round_number || 1} / {gameState.total_rounds}
          </span>
          <span className="geo-type-pill">
            {isTrivia
              ? prompt?.category || "Trivia"
              : isVocab
              ? "Vocab · EN → 汉字"
              : isHigherLower
              ? `${prompt?.emoji || "⚖️"} ${prompt?.category || "Higher or Lower"}`
              : isEstimating
              ? `📏 ${prompt?.category || "Estimating"}`
              : isRankIt
              ? `📊 ${prompt?.category || "Rank It!"}`
              : isDoubleOrNothing
              ? `🎲 Double or Nothing · ${prompt?.category || "Trivia"}`
              : isRealOrBs
              ? `🤯 Real or BS? · ${prompt?.category || "China"}`
              : isSubway
              ? "Beijing Subway"
              : prompt?.type === "pin_the_dish"
              ? "🍜 Pin the Dish"
              : prompt?.type === "video_geoguess"
              ? "🎥 Street Video"
              : prompt?.type === "beijing_district"
              ? "Beijing District"
              : prompt?.type === "beijing_site"
              ? "Beijing Landmark"
              : prompt?.type === "province"
              ? "Province"
              : "City"}
          </span>
          {isMapRound && prompt && !isVideoGeoguess && (
            <div className="geo-target-prompt">
              <span className="geo-target-zh">{prompt.zh}</span>
              {!chineseOnly && (
                <span className="geo-target-sub">
                  {prompt.pinyin} · {prompt.en}
                </span>
              )}
            </div>
          )}
          {isVideoGeoguess && prompt && (
            <div className="geo-target-prompt">
              {gameState.phase === "reveal" && reveal?.target ? (
                <>
                  <span className="geo-target-zh">{reveal.target.zh}</span>
                  <span className="geo-target-sub">
                    {reveal.target.pinyin} · {reveal.target.en}
                  </span>
                </>
              ) : (
                <span className="geo-target-sub" style={{ fontWeight: 620 }}>
                  Watch the street walk & drop your pin on the China map
                </span>
              )}
            </div>
          )}
          {isSubway && prompt && (
            <div className="geo-target-prompt">
              <span className="geo-target-zh">Which is {prompt.name}?</span>
              <span className="geo-target-sub">{prompt.zh}</span>
            </div>
          )}
          {(isTrivia ||
            isVocab ||
            isHigherLower ||
            isEstimating ||
            isRankIt ||
            isDoubleOrNothing ||
            isRealOrBs) && (
            <span className="geo-target-sub" style={{ fontWeight: 620 }}>
              {isVocab
                ? "Hit or Miss · 5,000 pts"
                : isHigherLower || isRealOrBs
                ? "4-Step Streak · 1,250 pts each"
                : isEstimating
                ? "Slider Estimate · up to 5,000 pts"
                : isRankIt
                ? "Sort 1–4 · 1,250 pts per slot"
                : isDoubleOrNothing
                ? "Risk Round · ±Bet (500–5,000)"
                : "Single Choice · 5,000 pts"}
            </span>
          )}
        </div>

        <div className="geo-hud-right">
          {displaySeconds !== null && gameState.phase === "playing" && (
            <span
              className={`geo-timer-pill${
                displaySeconds <= 5
                  ? " urgent"
                  : displaySeconds <= 10
                  ? " warn"
                  : ""
              }`}
            >
              <Clock size={13} />
              <span>{displaySeconds}s</span>
            </span>
          )}
          <GameVoiceBar
            voiceEnabled={realtime.voiceEnabled}
            micMuted={realtime.micMuted}
            voiceCount={realtime.voicePeers.length}
            soundMuted={soundMuted}
            onToggleVoice={() => void realtime.toggleVoiceChat()}
            onToggleMicMute={realtime.toggleMicMute}
            onToggleSoundMuted={() => setSoundMuted((v) => !v)}
          />
          {isMapRound && (
            <button
              type="button"
              className="practice-tool-btn pressable"
              onClick={() => setChineseOnly((v) => !v)}
              title={chineseOnly ? "Show Pinyin & English" : "Chinese-only challenge"}
            >
              {chineseOnly ? <Eye size={13} /> : <EyeOff size={13} />}
              <span>{chineseOnly ? "Show Hints" : "中文 Only"}</span>
            </button>
          )}
          <button
            type="button"
            className="practice-tool-btn pressable"
            onClick={() => void handleCopyInvite()}
            title="Copy room invite link"
          >
            {copiedLink ? <Check size={13} /> : <Link2 size={13} />}
            <span>{copiedLink ? "Copied" : gameState.code}</span>
          </button>
          <button
            type="button"
            className="icon-btn pressable"
            onClick={handleLeave}
            title="Leave game"
            aria-label="Leave game"
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>

      {/* Host Idle-Player Kick Suggestion Banner (after 2 missed rounds in a row) */}
      {isHost &&
        (() => {
          const suggestions = (gameState.kick_suggestions || []).filter(
            (s) => (dismissedKickMap[s.id] ?? 0) < s.missed_streak
          );
          if (suggestions.length === 0) return null;
          return (
            <div className="geo-kick-stack">
              {suggestions.map((s) => (
                <div key={s.id} className="geo-kick-banner">
                  <div className="geo-kick-banner-left">
                    <span
                      className="geo-player-dot"
                      style={{ background: s.color }}
                    />
                    <span>
                      <strong>{s.name}</strong> missed {s.missed_streak} rounds in
                      a row. Kick them from the room?
                    </span>
                  </div>
                  <div className="geo-kick-banner-actions">
                    <button
                      type="button"
                      className="geo-kick-btn pressable"
                      disabled={kickingId === s.id}
                      onClick={() => void handleKickPlayer(s.id)}
                    >
                      {kickingId === s.id ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <UserMinus size={13} />
                      )}
                      <span>Kick</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn pressable"
                      title="Dismiss suggestion"
                      aria-label="Dismiss suggestion"
                      onClick={() =>
                        setDismissedKickMap((prev) => ({
                          ...prev,
                          [s.id]: s.missed_streak,
                        }))
                      }
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

      {/* Main Stage (Map OR Trivia) + Side Leaderboard */}
      <div className="geo-stage-grid">
        {isSubway && prompt ? (
          <div className="geo-map-card">
            <div className="geo-map-viewport">
              <div className="geo-zoom-controls" aria-label="Map zoom controls">
                <button
                  type="button"
                  className="geo-zoom-btn pressable"
                  onClick={() => adjustZoom(0.75)}
                  disabled={zoom >= 8}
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

              <svg
                ref={svgRef}
                viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
                className={`geo-map-svg${zoom > 1 ? " zoomed" : ""}`}
                onPointerDown={handleMapPointerDown}
                onPointerMove={handleMapPointerMove}
                onPointerUp={(e) => {
                  releaseTouchPointer(e);
                  dragRef.current = null;
                }}
                onPointerCancel={(e) => {
                  releaseTouchPointer(e);
                  dragRef.current = null;
                }}
                role="img"
                aria-label="Interactive Beijing Subway Lines Map"
              >
                <rect x={0} y={0} width={MAP_W} height={MAP_H} className="geo-bj-bg" />
                {/* Realistic No-Labels CartoDB Voyager Map of Urban Beijing */}
                <g style={{ pointerEvents: "none" }}>
                  {subwayTiles.map((t) => (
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
                  {subwayGeom.districts.map((d) => (
                    <path
                      key={d.name}
                      d={d.d}
                      className="geo-bj-district-subtle"
                      style={{ strokeWidth: 1 * pinScale }}
                    />
                  ))}
                </g>

                {/* Pre-drawn 16 Beijing Subway Lines — hover highlights, click selects & stays thick when locked! */}
                <g>
                  {subwayGeom.lines.map((ln) => {
                    const lockedId = gameState.my_guess?.line_id;
                    const isLockedChoice = Boolean(lockedId) && lockedId === ln.id;
                    const isDraftChoice =
                      gameState.phase === "playing" && !lockedId && draftLineId === ln.id;
                    const isSelectedOrLocked = isLockedChoice || isDraftChoice;
                    const isHover =
                      gameState.phase === "playing" &&
                      !lockedId &&
                      hoveredLineId === ln.id;
                    const isReveal = gameState.phase === "reveal" && reveal?.subway_target;
                    const isCorrectLine = isReveal && reveal.subway_target!.id === ln.id;
                    const wrongPickedByMe =
                      isReveal &&
                      !isCorrectLine &&
                      reveal.guesses.some(
                        (g) => g.player_id === playerId && g.line_id === ln.id
                      );

                    let strokeColor = "#334155";
                    let strokeWidth = 4.2 * pinScale;
                    let opacity = 0.88;
                    if (isCorrectLine) {
                      strokeColor = ln.color;
                      strokeWidth = 8.5 * pinScale;
                      opacity = 1;
                    } else if (wrongPickedByMe) {
                      strokeColor = "#ff453a";
                      strokeWidth = 7.2 * pinScale;
                      opacity = 0.98;
                    } else if (isSelectedOrLocked) {
                      strokeColor = "#0071e3";
                      strokeWidth = 7.8 * pinScale;
                      opacity = 1;
                    } else if (isHover) {
                      strokeColor = "#0ea5e9";
                      strokeWidth = 7.4 * pinScale;
                      opacity = 1;
                    } else if (isReveal) {
                      opacity = 0.28;
                    }

                    return (
                      <g key={ln.id}>
                        {/* Crisp white halo casing so every subway line stands out cleanly on real map tiles */}
                        <path
                          d={ln.d}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth={strokeWidth + 3.2 * pinScale}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeOpacity={isReveal && !isCorrectLine && !wrongPickedByMe ? 0.25 : 0.92}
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
                          style={{
                            pointerEvents: "none",
                            transition: "stroke 110ms ease, stroke-width 110ms ease",
                          }}
                        />
                        {/* Wide transparent hit area for effortless hover & click selection */}
                        <path
                          d={ln.d}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={18 * pinScale}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={{
                            cursor:
                              gameState.phase === "playing" && !lockedId
                                ? "pointer"
                                : "default",
                          }}
                          onMouseEnter={() => setHoveredLineId(ln.id)}
                          onMouseLeave={() =>
                            setHoveredLineId((prev) => (prev === ln.id ? null : prev))
                          }
                          onPointerDown={(e) => {
                            if (gameState.phase === "playing" && !lockedId) {
                              e.stopPropagation();
                              setDraftLineId(ln.id);
                            }
                          }}
                        />
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>

            <div className="geo-map-bar">
              {gameState.phase === "playing" ? (
                gameState.my_guess ? (
                  <div className="geo-waiting-row">
                    <div className="discover-loading-pill">
                      <Loader2 size={14} className="spin" />
                      <span>
                        Line locked! Waiting for other players (
                        {gameState.players.filter((p) => p.has_guessed).length}/
                        {gameState.players.length})
                      </span>
                    </div>
                    {isHost && (
                      <button
                        type="button"
                        className="practice-tool-btn pressable"
                        onClick={() => void handleAdvance()}
                        disabled={busy}
                      >
                        <Flag size={13} />
                        <span>Reveal Now</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="geo-action-row">
                    <span className="practice-shortcut-hint">
                      {draftLineId
                        ? "Subway line selected — click another to switch, or lock in"
                        : "Hover over any subway line to highlight it, then click to select"}
                    </span>
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      disabled={!draftLineId || submittingGuess}
                      onClick={() => void handleLockSubwayGuess()}
                    >
                      {submittingGuess ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <Check size={14} strokeWidth={2.5} />
                      )}
                      <span>Lock In Line</span>
                    </button>
                  </div>
                )
              ) : reveal?.subway_target ? (
                <div className="geo-reveal-bar">
                  <div className="geo-reveal-fact">
                    <strong style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                      <span
                        className="geo-player-dot"
                        style={{ background: reveal.subway_target.color }}
                      />
                      {reveal.subway_target.name} ({reveal.subway_target.zh})
                    </strong>
                    {(() => {
                      const mySubGuess = reveal.guesses.find(
                        (g) => g.player_id === playerId
                      );
                      if (
                        mySubGuess &&
                        !mySubGuess.is_correct &&
                        mySubGuess.line_id
                      ) {
                        const picked = BEIJING_SUBWAY_MAP[mySubGuess.line_id];
                        if (picked) {
                          return (
                            <p style={{ color: "#ff453a", fontWeight: 560 }}>
                              You selected: {picked.name} ({picked.zh})
                            </p>
                          );
                        }
                      }
                      return null;
                    })()}
                    {reveal.subway_target.fact && <p>{reveal.subway_target.fact}</p>}
                  </div>
                  {isHost ? (
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      onClick={() => void handleAdvance()}
                      disabled={busy}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                      <span>
                        {gameState.current_round >= gameState.total_rounds
                          ? "See Final Results"
                          : "Next Round"}
                      </span>
                    </button>
                  ) : (
                    <span className="practice-shortcut-hint">
                      Waiting for host to continue…
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : isVocab && prompt ? (
          <div className="geo-trivia-card">
            <div className="geo-trivia-body">
              <span className="geo-trivia-cat">
                <BookOpen size={13} />
                <span>
                  English → 汉字
                  {prompt.hsk_level ? ` · HSK ${prompt.hsk_level}` : ""}
                </span>
              </span>
              <h2 className="geo-vocab-prompt-en">{prompt.en}</h2>

              {gameState.phase === "playing" ? (
                gameState.my_guess ? (
                  <div className="geo-vocab-locked-box">
                    <span>Your answer:</span>
                    <strong>{gameState.my_guess.text_answer}</strong>
                  </div>
                ) : (
                  <form
                    className="geo-vocab-form"
                    onSubmit={(e) => void handleLockVocabGuess(e)}
                  >
                    <input
                      type="text"
                      className="geo-vocab-input"
                      value={draftVocab}
                      onChange={(e) => setDraftVocab(e.target.value)}
                      placeholder="Type Chinese characters (汉字)…"
                      maxLength={32}
                      autoFocus
                      disabled={submittingGuess}
                    />
                    <button
                      type="submit"
                      className="deck-save-btn pressable"
                      style={{ height: 46, padding: "0 1.25rem" }}
                      disabled={!draftVocab.trim() || submittingGuess}
                    >
                      {submittingGuess ? (
                        <>
                          <Loader2 size={15} className="spin" />
                          <span>Judging…</span>
                        </>
                      ) : (
                        <>
                          <Check size={15} strokeWidth={2.5} />
                          <span>Lock In</span>
                        </>
                      )}
                    </button>
                  </form>
                )
              ) : reveal?.vocab_answer ? (
                <div className="geo-vocab-reveal">
                  <div className="geo-vocab-canonical">
                    <span className="geo-vocab-zh">
                      {reveal.vocab_answer.canonical_zh}
                    </span>
                    <span className="geo-vocab-py">
                      {reveal.vocab_answer.pinyin}
                    </span>
                    {reveal.vocab_answer.accepted_zh.length > 1 && (
                      <span className="geo-vocab-alts">
                        Also accepted:{" "}
                        {reveal.vocab_answer.accepted_zh
                          .filter((w) => w !== reveal.vocab_answer?.canonical_zh)
                          .join(" / ")}
                      </span>
                    )}
                  </div>

                  <div className="geo-vocab-answers-list">
                    {reveal.guesses.map((g) => (
                      <div
                        key={g.player_id}
                        className={`geo-vocab-ans-row ${
                          g.is_correct ? "is-hit" : "is-miss"
                        }`}
                      >
                        <span
                          className="geo-player-dot"
                          style={{ background: g.color }}
                        />
                        <strong>{g.name}</strong>
                        <span className="geo-vocab-typed">
                          {g.text_answer || "—"}
                        </span>
                        {g.note && <span className="geo-vocab-note">{g.note}</span>}
                        <span
                          className={`geo-hit-pill ${
                            g.is_correct ? "hit" : "miss"
                          }`}
                        >
                          {g.is_correct ? "HIT +5,000" : "MISS"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="geo-map-bar">
              {gameState.phase === "playing" ? (
                gameState.my_guess ? (
                  <div className="geo-waiting-row">
                    <div className="discover-loading-pill">
                      <Loader2 size={14} className="spin" />
                      <span>
                        Answer locked! Waiting for other players (
                        {gameState.players.filter((p) => p.has_guessed).length}/
                        {gameState.players.length})
                      </span>
                    </div>
                    {isHost && (
                      <button
                        type="button"
                        className="practice-tool-btn pressable"
                        onClick={() => void handleAdvance()}
                        disabled={busy}
                      >
                        <Flag size={13} />
                        <span>Reveal Now</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="practice-shortcut-hint">
                    Synonyms &amp; natural equivalents are judged as Hit or Miss by AI
                  </span>
                )
              ) : (
                <div className="geo-reveal-bar">
                  <span className="practice-shortcut-hint">
                    {reveal?.vocab_answer
                      ? `${reveal.vocab_answer.en} → ${reveal.vocab_answer.canonical_zh}`
                      : ""}
                  </span>
                  {isHost ? (
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      onClick={() => void handleAdvance()}
                      disabled={busy}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                      <span>
                        {gameState.current_round >= gameState.total_rounds
                          ? "See Final Results"
                          : "Next Round"}
                      </span>
                    </button>
                  ) : (
                    <span className="practice-shortcut-hint">
                      Waiting for host to continue…
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : isHigherLower && prompt && prompt.left && prompt.right ? (
          <HigherLowerGauntletCard
            prompt={prompt}
            phase={gameState.phase}
            reveal={reveal}
            players={gameState.players}
            isHost={isHost}
            busy={busy}
            submittingGuess={submittingGuess}
            isLastRound={gameState.current_round >= gameState.total_rounds}
            onSubmitStep={async (choice) => {
              if (!sessionCode || !playerId) return;
              setSubmittingGuess(true);
              setError("");
              try {
                const st = await submitGeoGuessApi(sessionCode, playerId, {
                  choiceIndex: choice,
                });
                setGameState(st);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Could not submit choice."
                );
              } finally {
                setSubmittingGuess(false);
              }
            }}
            onAdvance={() => void handleAdvance()}
          />
        ) : isEstimating && prompt ? (
          <EstimatingSliderCard
            prompt={prompt}
            phase={gameState.phase}
            myEstimate={gameState.my_guess?.estimate_value}
            reveal={reveal}
            players={gameState.players}
            playerId={playerId}
            isHost={isHost}
            busy={busy}
            submittingGuess={submittingGuess}
            isLastRound={gameState.current_round >= gameState.total_rounds}
            onSubmitEstimate={async (val) => {
              if (!sessionCode || !playerId) return;
              setSubmittingGuess(true);
              setError("");
              try {
                const st = await submitGeoGuessApi(sessionCode, playerId, {
                  estimateValue: val,
                });
                setGameState(st);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Could not submit estimate."
                );
              } finally {
                setSubmittingGuess(false);
              }
            }}
            onAdvance={() => void handleAdvance()}
          />
        ) : isRankIt && prompt ? (
          <RankItCard
            key={prompt.id}
            prompt={prompt}
            phase={gameState.phase}
            myOrder={gameState.my_guess?.order}
            reveal={reveal}
            players={gameState.players}
            playerId={playerId}
            isHost={isHost}
            busy={busy}
            submittingGuess={submittingGuess}
            isLastRound={gameState.current_round >= gameState.total_rounds}
            onSubmitOrder={async (order) => {
              if (!sessionCode || !playerId) return;
              setSubmittingGuess(true);
              setError("");
              try {
                const st = await submitGeoGuessApi(sessionCode, playerId, {
                  order,
                });
                setGameState(st);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Could not submit order."
                );
              } finally {
                setSubmittingGuess(false);
              }
            }}
            onAdvance={() => void handleAdvance()}
          />
        ) : isDoubleOrNothing && prompt ? (
          <DoubleOrNothingCard
            key={prompt.id}
            prompt={prompt}
            phase={gameState.phase}
            myGuess={gameState.my_guess}
            reveal={reveal}
            players={gameState.players}
            playerId={playerId}
            isHost={isHost}
            busy={busy}
            submittingGuess={submittingGuess}
            isLastRound={gameState.current_round >= gameState.total_rounds}
            onLockWager={async (wager) => {
              if (!sessionCode || !playerId) return;
              setSubmittingGuess(true);
              setError("");
              try {
                const st = await submitGeoGuessApi(sessionCode, playerId, {
                  wager,
                });
                setGameState(st);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Could not lock wager."
                );
              } finally {
                setSubmittingGuess(false);
              }
            }}
            onSubmitChoice={async (choiceIdx) => {
              if (!sessionCode || !playerId) return;
              setSubmittingGuess(true);
              setError("");
              try {
                const st = await submitGeoGuessApi(sessionCode, playerId, {
                  choiceIndex: choiceIdx,
                });
                setGameState(st);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Could not submit answer."
                );
              } finally {
                setSubmittingGuess(false);
              }
            }}
            onAdvance={() => void handleAdvance()}
          />
        ) : isRealOrBs && prompt ? (
          <RealOrBsGauntletCard
            prompt={prompt}
            phase={gameState.phase}
            reveal={reveal}
            players={gameState.players}
            isHost={isHost}
            busy={busy}
            submittingGuess={submittingGuess}
            isLastRound={gameState.current_round >= gameState.total_rounds}
            onSubmitStep={async (choice) => {
              if (!sessionCode || !playerId) return;
              setSubmittingGuess(true);
              setError("");
              try {
                const st = await submitGeoGuessApi(sessionCode, playerId, {
                  choiceIndex: choice,
                });
                setGameState(st);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Could not submit choice."
                );
              } finally {
                setSubmittingGuess(false);
              }
            }}
            onAdvance={() => void handleAdvance()}
          />
        ) : isTrivia && prompt ? (
          <div className="geo-trivia-card">
            <div className="geo-trivia-body">
              <span className="geo-trivia-cat">
                <BookOpen size={13} />
                <span>{prompt.category || "China Trivia"}</span>
              </span>
              <h2 className="geo-trivia-question">{prompt.question}</h2>

              <div className="geo-trivia-options">
                {(prompt.options || []).map((opt, idx) => {
                  const lockedIdx = gameState.my_guess?.choice_index;
                  const isSelected =
                    gameState.phase === "playing"
                      ? lockedIdx !== undefined
                        ? lockedIdx === idx
                        : draftChoice === idx
                      : false;
                  const isReveal = gameState.phase === "reveal" && reveal;
                  const isCorrectOpt = isReveal && reveal.correct_index === idx;
                  const pickers = isReveal
                    ? reveal.guesses.filter((g) => g.choice_index === idx)
                    : [];
                  const myWrongPick =
                    isReveal &&
                    !isCorrectOpt &&
                    pickers.some((g) => g.player_id === playerId);

                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`geo-trivia-opt pressable${
                        isSelected ? " selected" : ""
                      }${isCorrectOpt ? " correct" : ""}${
                        myWrongPick ? " wrong" : ""
                      }`}
                      disabled={
                        gameState.phase !== "playing" || lockedIdx !== undefined
                      }
                      onClick={() => setDraftChoice(idx)}
                    >
                      <span className="geo-opt-letter">{CHOICE_LETTERS[idx]}</span>
                      <span className="geo-opt-text">{opt}</span>
                      {isCorrectOpt && (
                        <Check size={16} strokeWidth={2.6} style={{ color: "var(--green)" }} />
                      )}
                      {myWrongPick && (
                        <X size={16} strokeWidth={2.6} style={{ color: "#ff453a" }} />
                      )}
                      {pickers.length > 0 && (
                        <span className="geo-opt-pickers">
                          {pickers.map((p) => (
                            <span
                              key={p.player_id}
                              className="geo-player-dot"
                              style={{ background: p.color }}
                              title={p.name}
                            />
                          ))}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="geo-map-bar">
              {gameState.phase === "playing" ? (
                gameState.my_guess ? (
                  <div className="geo-waiting-row">
                    <div className="discover-loading-pill">
                      <Loader2 size={14} className="spin" />
                      <span>
                        Answer locked! Waiting for other players (
                        {gameState.players.filter((p) => p.has_guessed).length}/
                        {gameState.players.length})
                      </span>
                    </div>
                    {isHost && (
                      <button
                        type="button"
                        className="practice-tool-btn pressable"
                        onClick={() => void handleAdvance()}
                        disabled={busy}
                      >
                        <Flag size={13} />
                        <span>Reveal Now</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="geo-action-row">
                    <span className="practice-shortcut-hint">
                      Pick one answer above, then lock it in
                    </span>
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      disabled={draftChoice === null || submittingGuess}
                      onClick={() => void handleLockTriviaGuess()}
                    >
                      {submittingGuess ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <Check size={14} strokeWidth={2.5} />
                      )}
                      <span>Lock In Answer</span>
                    </button>
                  </div>
                )
              ) : reveal ? (
                <div className="geo-reveal-bar">
                  <div className="geo-reveal-fact">
                    <strong>Answer: {prompt.options?.[reveal.correct_index ?? 0]}</strong>
                    {reveal.fact && <p>{reveal.fact}</p>}
                  </div>
                  {isHost ? (
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      onClick={() => void handleAdvance()}
                      disabled={busy}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                      <span>
                        {gameState.current_round >= gameState.total_rounds
                          ? "See Final Results"
                          : "Next Round"}
                      </span>
                    </button>
                  ) : (
                    <span className="practice-shortcut-hint">
                      Waiting for host to continue…
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="geo-map-card">
            <div className="geo-map-viewport">
              {isVideoGeoguess && prompt?.youtube_id && (
                <YouTubeGeoPlayer
                  key={`${prompt.id}-${prompt.youtube_id}`}
                  youtubeId={prompt.youtube_id}
                  startSec={prompt.start_sec ?? 60}
                  durationSec={prompt.duration_sec ?? 600}
                  isReveal={gameState.phase === "reveal"}
                  revealedLabel={
                    reveal?.target
                      ? `${reveal.target.zh} · ${reveal.target.en}`
                      : undefined
                  }
                />
              )}
              {/* Floating Apple-glass Zoom Controls */}
              <div className="geo-zoom-controls" aria-label="Map zoom controls">
                <button
                  type="button"
                  className="geo-zoom-btn pressable"
                  onClick={() => adjustZoom(0.75)}
                  disabled={zoom >= 8}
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

              <svg
                ref={svgRef}
                viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
                className={`geo-map-svg${
                  gameState.phase === "playing" && !gameState.my_guess
                    ? " interactive"
                    : ""
                }${zoom > 1 ? " zoomed" : ""}`}
                onPointerDown={handleMapPointerDown}
                onPointerMove={handleMapPointerMove}
                onPointerUp={(e) => handleMapPointerUp(e, activeScope)}
                onPointerCancel={(e) => {
                  releaseTouchPointer(e);
                  dragRef.current = null;
                }}
                role="img"
                aria-label={isBeijingMap ? "Interactive map of Beijing" : "Interactive map of China"}
              >
                <rect
                  x={0}
                  y={0}
                  width={MAP_W}
                  height={MAP_H}
                  className={isBeijingMap ? "geo-bj-bg" : "geo-map-bg"}
                />

                {/* Realistic No-Labels CartoDB Voyager Map of Beijing (green parks, blue lakes/rivers, gray roads, ZERO labels!) */}
                {isBeijingMap && (
                  <g style={{ pointerEvents: "none" }}>
                    {beijingTiles.map((t) => (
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
                  </g>
                )}

                {/* 34 China Provinces OR 16 Beijing Districts */}
                <g>
                  {activeRegionPaths.map((p) => {
                    const isTargetRegion =
                      Boolean(reveal?.target?.map_name) &&
                      p.name === reveal?.target?.map_name;
                    return (
                      <path
                        key={p.name}
                        d={p.d}
                        className={`${
                          isBeijingMap ? "geo-bj-district" : "geo-province-path"
                        }${isTargetRegion ? " target-province" : ""}`}
                        style={{ strokeWidth: 1.15 * pinScale }}
                      />
                    );
                  })}
                </g>

                {/* Reveal Phase: Distance lines + all players' pins + true target */}
                {reveal?.target && targetPt && (
                  <g>
                    {reveal.guesses.map((g) => {
                      if (g.lat === undefined || g.lng === undefined) return null;
                      const pt = projectLatLng(g.lat, g.lng, activeScope);
                      return (
                        <g key={g.player_id}>
                          {!g.inside_province && (
                            <line
                              x1={pt.x}
                              y1={pt.y}
                              x2={targetPt.x}
                              y2={targetPt.y}
                              stroke={g.color}
                              strokeWidth={2.2 * pinScale}
                              strokeDasharray={`${6 * pinScale} ${5 * pinScale}`}
                              strokeOpacity={0.85}
                            />
                          )}
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={7 * pinScale}
                            fill={g.color}
                            stroke="#ffffff"
                            strokeWidth={2.2 * pinScale}
                          />
                          <text
                            x={pt.x}
                            y={pt.y - 12 * pinScale}
                            textAnchor="middle"
                            className="geo-pin-label"
                            style={{ fontSize: `${11 * pinScale}px` }}
                          >
                            {g.name}
                          </text>
                        </g>
                      );
                    })}

                    {/* Target pin beacon for cities & Beijing landmarks */}
                    {(reveal.target.type === "city" ||
                      reveal.target.type === "beijing_site") && (
                      <>
                        <circle
                          cx={targetPt.x}
                          cy={targetPt.y}
                          r={18 * pinScale}
                          fill="rgba(48, 209, 88, 0.22)"
                        />
                        <circle
                          cx={targetPt.x}
                          cy={targetPt.y}
                          r={8 * pinScale}
                          fill="#30d158"
                          stroke="#ffffff"
                          strokeWidth={2.5 * pinScale}
                        />
                      </>
                    )}
                  </g>
                )}

                {/* Playing Phase: User's draft or locked pin */}
                {gameState.phase === "playing" && activePinPt && (
                  <g>
                    <circle
                      cx={activePinPt.x}
                      cy={activePinPt.y}
                      r={14 * pinScale}
                      fill="rgba(0, 113, 227, 0.22)"
                    />
                    <circle
                      cx={activePinPt.x}
                      cy={activePinPt.y}
                      r={7 * pinScale}
                      fill={myPlayer?.color || "#0071e3"}
                      stroke="#ffffff"
                      strokeWidth={2.5 * pinScale}
                    />
                  </g>
                )}
              </svg>
            </div>

            {/* Bottom Map Action Bar */}
            <div className="geo-map-bar">
              {gameState.phase === "playing" ? (
                gameState.my_guess ? (
                  <div className="geo-waiting-row">
                    <div className="discover-loading-pill">
                      <Loader2 size={14} className="spin" />
                      <span>
                        Guess locked! Waiting for other players (
                        {gameState.players.filter((p) => p.has_guessed).length}/
                        {gameState.players.length})
                      </span>
                    </div>
                    {isHost && (
                      <button
                        type="button"
                        className="practice-tool-btn pressable"
                        onClick={() => void handleAdvance()}
                        disabled={busy}
                      >
                        <Flag size={13} />
                        <span>Reveal Now</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="geo-action-row">
                    <span className="practice-shortcut-hint">
                      {draftPin
                        ? "Pin placed — tap anywhere to move it, or lock in your guess"
                        : zoom > 1
                        ? "Drag to pan · Tap to drop your pin"
                        : "Click anywhere on the map to drop your pin"}
                    </span>
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      disabled={!draftPin || submittingGuess}
                      onClick={() => void handleLockMapGuess()}
                    >
                      {submittingGuess ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <Target size={14} />
                      )}
                      <span>Lock In Guess</span>
                    </button>
                  </div>
                )
              ) : reveal?.target ? (
                <div className="geo-reveal-bar">
                  <div className="geo-reveal-fact">
                    <strong>
                      {reveal.target.zh} ({reveal.target.en})
                    </strong>
                    {reveal.target.region &&
                      reveal.target.region !== reveal.target.en && (
                        <span className="geo-reveal-region">
                          {" "}
                          · {reveal.target.region}
                        </span>
                      )}
                    {(() => {
                      const myMapGuess = reveal.guesses.find(
                        (g) => g.player_id === playerId
                      );
                      if (
                        myMapGuess &&
                        !myMapGuess.inside_province &&
                        myMapGuess.picked_region
                      ) {
                        return (
                          <p style={{ color: "#ff453a", fontWeight: 560 }}>
                            You clicked in: {myMapGuess.picked_region.en} (
                            {myMapGuess.picked_region.zh})
                          </p>
                        );
                      }
                      return null;
                    })()}
                    {reveal.target.fact && <p>{reveal.target.fact}</p>}
                  </div>
                  {isHost ? (
                    <button
                      type="button"
                      className="deck-save-btn pressable"
                      onClick={() => void handleAdvance()}
                      disabled={busy}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                      <span>
                        {gameState.current_round >= gameState.total_rounds
                          ? "See Final Results"
                          : "Next Round"}
                      </span>
                    </button>
                  ) : (
                    <span className="practice-shortcut-hint">
                      Waiting for host to continue…
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        )}

        {/* Right Side Scoreboard & Round Breakdown */}
        <aside className="geo-sidebar-card">
          <div className="geo-side-section">
            <div className="discover-section-label">
              <Award size={13} />
              <span>Leaderboard</span>
            </div>
            <div className="geo-lb-list">
              {gameState.players.map((p, idx) => (
                <div
                  key={p.id}
                  className={`geo-lb-row${p.id === playerId ? " is-me" : ""}`}
                >
                  <span className="geo-lb-rank">{idx + 1}</span>
                  <span className="geo-player-dot" style={{ background: p.color }} />
                  <span className="geo-lb-name">{p.name}</span>
                  {realtime.voicePeers.includes(p.id) && (
                    <Mic size={12} style={{ color: "var(--green)" }} />
                  )}
                  {gameState.phase === "playing" && p.has_guessed && (
                    <Check size={13} style={{ color: "var(--green)" }} />
                  )}
                  {isHost && !p.is_host && (p.missed_streak ?? 0) >= 2 && (
                    <button
                      type="button"
                      className="geo-lb-kick-btn pressable"
                      title={`Kick ${p.name} (missed ${p.missed_streak} rounds)`}
                      aria-label={`Kick ${p.name}`}
                      disabled={kickingId === p.id}
                      onClick={() => void handleKickPlayer(p.id)}
                    >
                      <UserMinus size={12} />
                    </button>
                  )}
                  <span className="geo-lb-score">{p.score.toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>

          <AnimatePresence>
            {reveal && reveal.guesses.length > 0 && (
              <motion.div
                className="geo-side-section"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ type: "spring", bounce: 0, duration: 0.25 }}
              >
                <div className="discover-section-label">
                  <Target size={13} />
                  <span>Round {gameState.current_round} Results</span>
                </div>
                <div className="geo-round-results">
                  {reveal.guesses.map((g) => (
                    <div key={g.player_id} className="geo-rr-row">
                      <span
                        className="geo-player-dot"
                        style={{ background: g.color }}
                      />
                      <span className="geo-rr-name">{g.name}</span>
                      <span className="geo-rr-dist">
                        {reveal.type === "trivia"
                          ? g.is_correct
                            ? "Correct"
                            : "Missed"
                          : reveal.type === "double_or_nothing"
                          ? `Bet ${(g.wager ?? 0).toLocaleString()} · ${
                              g.is_correct ? "Won" : "Lost"
                            }`
                          : reveal.type === "rank_it"
                          ? `${g.correct_slots ?? 0}/4 in place`
                          : reveal.type === "higher_lower" ||
                            reveal.type === "real_or_bs"
                          ? `${g.hl_streak ?? 0}/4 streak`
                          : reveal.type === "estimating"
                          ? `${Number(g.estimate_value ?? 0).toLocaleString()}${
                              reveal.unit ? ` ${reveal.unit}` : ""
                            }`
                          : reveal.type === "beijing_subway"
                          ? g.is_correct
                            ? "Correct"
                            : g.line_id && BEIJING_SUBWAY_MAP[g.line_id]
                            ? `Picked ${BEIJING_SUBWAY_MAP[g.line_id].name}`
                            : "Missed"
                          : reveal.type === "vocab"
                          ? g.is_correct
                            ? `Hit (${g.text_answer})`
                            : `Miss (${g.text_answer || "—"})`
                          : g.inside_province
                          ? "Inside!"
                          : g.picked_region
                          ? `${g.distance_km} km · ${g.picked_region.zh}`
                          : `${g.distance_km} km`}
                      </span>
                      <span
                        className={`geo-rr-pts${g.glitch_5x ? " glitch-boost" : ""}`}
                        style={
                          g.points < 0
                            ? { color: "#ff453a" }
                            : g.points === 0
                            ? { color: "var(--ink-tertiary)" }
                            : undefined
                        }
                      >
                        {g.glitch_5x
                          ? `⚡5× +${g.points.toLocaleString()}`
                          : g.points < 0
                          ? `${g.points.toLocaleString()}`
                          : `+${g.points.toLocaleString()}`}
                      </span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {error && <p className="ai-prompt-status err">{error}</p>}

          <GameSocialPanel
            players={gameState.players}
            myPlayerId={playerId}
            chatMessages={realtime.chatMessages}
            voiceError={realtime.voiceError}
            onSendChat={realtime.sendChat}
            onSendEmote={realtime.sendEmote}
          />
        </aside>
      </div>
    </div>
  );
}

type FinalStandingItem = NonNullable<GeoGameState["final_summary"]>["standings"][number];

function FinishedLeaderboardCard({
  standings,
  maxPossibleScore,
  totalRounds,
  playerId,
  isHost,
  busy,
  soundMuted,
  onRestart,
  onLeave,
}: {
  standings: FinalStandingItem[];
  maxPossibleScore: number;
  totalRounds: number;
  playerId: string | null;
  isHost: boolean;
  busy: boolean;
  soundMuted: boolean;
  onRestart: () => void;
  onLeave: () => void;
}) {
  const [progress, setProgress] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const chimePlayedRef = useRef(false);
  const soundMutedRef = useRef(soundMuted);
  soundMutedRef.current = soundMuted;

  const winner = standings[0];

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setProgress(1);
      setRevealed(true);
      return;
    }

    let rafId = 0;
    const delayMs = 450;
    const durationMs = 2800;
    const startTs = performance.now() + delayMs;

    const tick = (now: number) => {
      if (now < startTs) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      const raw = Math.min(1, (now - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - raw, 2.2);
      setProgress(eased);
      if (raw < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setProgress(1);
        setRevealed(true);
        if (!chimePlayedRef.current && !soundMutedRef.current) {
          chimePlayedRef.current = true;
          playWinnerRevealChime();
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handleSkip = () => {
    setProgress(1);
    setRevealed(true);
    if (!chimePlayedRef.current && !soundMutedRef.current) {
      chimePlayedRef.current = true;
      playWinnerRevealChime();
    }
  };

  const maxPos = useMemo(
    () => Math.max(1, ...standings.map((s) => Math.max(0, s.score))),
    [standings]
  );
  const maxNeg = useMemo(
    () => Math.max(0, ...standings.map((s) => Math.max(0, -s.score))),
    [standings]
  );

  const animatedRows = useMemo(() => {
    const posCap = maxPos * progress;
    const negCap = maxNeg * progress;
    const mapped = standings.map((s, finalIdx) => {
      const displayScore = revealed
        ? s.score
        : s.score >= 0
        ? Math.round(Math.min(s.score, posCap))
        : -Math.round(Math.min(-s.score, negCap));
      const barPct =
        displayScore > 0 ? Math.min(100, (displayScore / maxPos) * 100) : 0;
      return { item: s, finalIdx, displayScore, barPct };
    });

    if (revealed) {
      return mapped;
    }
    return [...mapped].sort((a, b) => {
      if (b.displayScore !== a.displayScore) {
        return b.displayScore - a.displayScore;
      }
      return a.item.name.localeCompare(b.item.name);
    });
  }, [standings, maxPos, maxNeg, progress, revealed]);

  return (
    <motion.div
      className="geo-finish-card"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        className={`geo-finish-trophy${revealed ? " is-revealed" : ""}`}
        animate={
          revealed
            ? { scale: [1, 1.14, 1] }
            : { scale: [1, 1.04, 1], opacity: [0.85, 1, 0.85] }
        }
        transition={
          revealed
            ? { duration: 0.45, ease: "easeOut" }
            : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }
        }
      >
        <Trophy size={30} strokeWidth={1.8} />
      </motion.div>

      <motion.h1
        key={revealed ? "winner" : "tallying"}
        className="hero-title"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.32 }}
      >
        {!revealed
          ? "Tallying final scores…"
          : standings.length > 1 && winner
          ? `${winner.name} wins!`
          : "Game Complete"}
      </motion.h1>

      <p className="hero-subtitle">
        {totalRounds} rounds · Max possible {maxPossibleScore.toLocaleString()} pts
      </p>

      <div className="geo-standings-list">
        {animatedRows.map(({ item: s, displayScore, barPct }, idx) => {
          const isWinnerRow = revealed && idx === 0;
          const isNegative = displayScore < 0;
          return (
            <motion.div
              key={s.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                opacity: { duration: 0.42, delay: idx * 0.09 },
                y: { duration: 0.42, delay: idx * 0.09 },
                layout: { type: "spring", stiffness: 320, damping: 30 },
              }}
              className={`geo-standing-row${isWinnerRow ? " is-first" : ""}${
                s.id === playerId ? " is-me" : ""
              }`}
            >
              <div className="geo-standing-row-top">
                <div className="geo-standing-rank">
                  {isWinnerRow ? (
                    <motion.span
                      initial={{ scale: 0, rotate: -25 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 460, damping: 18 }}
                      style={{ display: "inline-flex" }}
                    >
                      <Crown size={16} style={{ color: "#f59e0b" }} />
                    </motion.span>
                  ) : (
                    <span>#{idx + 1}</span>
                  )}
                </div>
                <span className="geo-player-dot" style={{ background: s.color }} />
                <div className="geo-standing-main">
                  <div className="geo-standing-name">
                    <strong>{s.name}</strong>
                    {s.id === playerId && <span className="geo-you-tag">You</span>}
                  </div>
                  <div className="geo-standing-meta">
                    <span>Avg {s.avg_distance_km} km</span>
                    <span>·</span>
                    <span>{s.accuracy_pct}% accuracy</span>
                    {s.trivia_total && s.trivia_total > 0 ? (
                      <>
                        <span>·</span>
                        <span>
                          Trivia {s.trivia_correct}/{s.trivia_total}
                        </span>
                      </>
                    ) : null}
                    {s.vocab_total && s.vocab_total > 0 ? (
                      <>
                        <span>·</span>
                        <span>
                          Vocab {s.vocab_correct}/{s.vocab_total}
                        </span>
                      </>
                    ) : null}
                    {s.best_round && (
                      <>
                        <span>·</span>
                        <span>
                          Best: {s.best_round.zh} (
                          {s.best_round.distance_km === 0
                            ? "Inside!"
                            : `${s.best_round.distance_km} km`}
                          )
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div
                  className={`geo-standing-score${isNegative ? " is-negative" : ""}`}
                >
                  <strong>{displayScore.toLocaleString()}</strong>
                  <span>pts</span>
                </div>
              </div>

              <div
                className={`geo-standing-bar-track${
                  isNegative ? " is-negative" : ""
                }`}
              >
                <div
                  className={`geo-standing-bar-fill${
                    isWinnerRow ? " is-winner" : ""
                  }`}
                  style={{
                    width: `${barPct}%`,
                    background: isWinnerRow ? undefined : s.color,
                  }}
                />
              </div>
            </motion.div>
          );
        })}
      </div>

      {!revealed && (
        <button
          type="button"
          className="geo-skip-reveal-btn"
          onClick={handleSkip}
        >
          Skip count-up
        </button>
      )}

      <motion.div
        className="geo-finish-actions"
        initial={false}
        animate={{ opacity: revealed ? 1 : 0.45 }}
        transition={{ duration: 0.3 }}
      >
        {isHost ? (
          <button
            type="button"
            className="practice-hero-btn pressable"
            style={{ maxWidth: 260 }}
            onClick={onRestart}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="spin" /> : <RotateCcw size={16} />}
            <span>Play Again</span>
          </button>
        ) : (
          <span className="practice-shortcut-hint">
            Waiting for host to start a rematch…
          </span>
        )}
        <button
          type="button"
          className="practice-tool-btn pressable"
          onClick={onLeave}
        >
          <LogOut size={14} />
          <span>Leave Room</span>
        </button>
      </motion.div>
    </motion.div>
  );
}


function HigherLowerGauntletCard({
  prompt,
  phase,
  reveal,
  players,
  isHost,
  busy,
  submittingGuess,
  isLastRound,
  onSubmitStep,
  onAdvance,
}: {
  prompt: NonNullable<GeoGameState["current_prompt"]>;
  phase: GeoGameState["phase"];
  reveal: GeoGameState["round_results"];
  players: GeoGameState["players"];
  isHost: boolean;
  busy: boolean;
  submittingGuess: boolean;
  isLastRound: boolean;
  onSubmitStep: (choice: -1 | 0 | 1) => Promise<void>;
  onAdvance: () => void;
}) {
  const stepSeconds = prompt.hl_step_seconds ?? 10;
  const totalSteps = prompt.hl_total_steps ?? 4;
  const currentStep = prompt.hl_step ?? 0;
  const streak = prompt.hl_streak ?? 0;
  const done = Boolean(prompt.hl_done) || phase === "reveal";
  const hiLabel = prompt.higher_label || "Higher";
  const loLabel = prompt.lower_label || "Lower";

  const [barPct, setBarPct] = useState(100);
  const [secsLeft, setSecsLeft] = useState(stepSeconds);
  const timedOutStepRef = useRef<string | null>(null);
  const onSubmitRef = useRef(onSubmitStep);
  onSubmitRef.current = onSubmitStep;

  const stepKey = `${prompt.id}_${currentStep}`;

  useEffect(() => {
    if (done || phase !== "playing") {
      return;
    }
    setBarPct(100);
    setSecsLeft(stepSeconds);
    const startTs = performance.now();
    const durationMs = stepSeconds * 1000;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTs;
      const rem = Math.max(0, durationMs - elapsed);
      setBarPct((rem / durationMs) * 100);
      setSecsLeft(Math.ceil(rem / 1000));
      if (rem <= 0) {
        if (timedOutStepRef.current !== stepKey) {
          timedOutStepRef.current = stepKey;
          void onSubmitRef.current(-1);
        }
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [stepKey, done, phase, stepSeconds]);

  const isReveal = phase === "reveal" && reveal && reveal.type === "higher_lower";
  const urgent = barPct <= 30;
  const warn = barPct > 30 && barPct <= 55;

  return (
    <div className="geo-trivia-card geo-hl-card">
      {/* Top 10-second shrinking bar (replaces timer for Higher or Lower) */}
      {phase === "playing" && !done && (
        <div className="geo-hl-timer-wrap">
          <div className="geo-hl-timer-track">
            <div
              className={`geo-hl-timer-fill${
                urgent ? " urgent" : warn ? " warn" : ""
              }`}
              style={{ width: `${barPct}%` }}
            />
          </div>
          <span
            className={`geo-hl-timer-secs${
              urgent ? " urgent" : warn ? " warn" : ""
            }`}
          >
            {secsLeft}s
          </span>
        </div>
      )}

      <div className="geo-hl-header">
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <span className="geo-trivia-cat">
            <span>{prompt.emoji || "⚖️"}</span>
            <span>{prompt.category || "Higher or Lower"}</span>
          </span>
          {prompt.metric && (
            <span className="geo-hl-metric-pill">{prompt.metric}</span>
          )}
        </div>

        {/* 4-Step Progress Pills */}
        <div className="geo-hl-steps-bar" aria-label="Streak progress">
          {Array.from({ length: totalSteps }, (_, idx) => {
            const passed = idx < streak;
            const failed =
              prompt.hl_failed_step !== null &&
              prompt.hl_failed_step !== undefined &&
              idx === prompt.hl_failed_step;
            const active = !done && idx === currentStep;
            return (
              <span
                key={idx}
                className={`geo-hl-step-dot${passed ? " is-passed" : ""}${
                  failed ? " is-failed" : ""
                }${active ? " is-active" : ""}`}
              >
                {passed ? (
                  <Check size={11} strokeWidth={3} />
                ) : failed ? (
                  <X size={11} strokeWidth={3} />
                ) : (
                  idx + 1
                )}
              </span>
            );
          })}
          <span className="geo-hl-score-chip">
            +{(streak * 1250).toLocaleString()} pts
          </span>
        </div>
      </div>

      {/* Feedback strip for the previous connected step */}
      {prompt.hl_last_reveal && !isReveal && (
        <div
          className={`geo-hl-step-toast ${
            prompt.hl_last_reveal.correct ? "is-ok" : "is-fail"
          }`}
        >
          {prompt.hl_last_reveal.correct ? (
            <>
              <Check size={14} strokeWidth={2.6} />
              <span>
                <strong>+1,250 pts!</strong> {prompt.hl_last_reveal.right_name} was{" "}
                <strong>{prompt.hl_last_reveal.right_display}</strong> — it moves left!
              </span>
            </>
          ) : (
            <>
              <X size={14} strokeWidth={2.6} />
              <span>
                {prompt.hl_last_reveal.timed_out ? "Time's up! " : "Out! "}
                {prompt.hl_last_reveal.right_name} is{" "}
                <strong>{prompt.hl_last_reveal.right_display}</strong> (vs{" "}
                {prompt.hl_last_reveal.left_display}). You finished with{" "}
                <strong>{streak}/4</strong> (+{(streak * 1250).toLocaleString()} pts).
              </span>
            </>
          )}
        </div>
      )}

      {isReveal && reveal.chain ? (
        <div className="geo-hl-chain-reveal">
          <div className="geo-hl-chain-label">Full 5-Item Connected Chain</div>
          <div className="geo-hl-chain-grid">
            {reveal.chain.map((it, idx) => (
              <div key={`${it.name}_${idx}`} className="geo-hl-chain-node">
                <span className="geo-hl-chain-idx">#{idx + 1}</span>
                <strong className="geo-hl-chain-name">{it.name}</strong>
                {it.zh && <span className="geo-hl-chain-zh">{it.zh}</span>}
                <span className="geo-hl-chain-val">{it.display}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="geo-hl-arena">
          {/* Left Surviving Reference Card */}
          <motion.div
            key={`left_${prompt.left?.name}`}
            className="geo-hl-side is-left"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="geo-hl-side-tag">
              {currentStep === 0 ? "Reference" : "Survivor"}
            </span>
            <h3 className="geo-hl-name">{prompt.left?.name}</h3>
            {prompt.left?.zh && (
              <div className="geo-hl-zh">{prompt.left.zh}</div>
            )}
            <div className="geo-hl-value">{prompt.left?.display}</div>
          </motion.div>

          <div className="geo-hl-vs" aria-hidden="true">
            VS
          </div>

          {/* Right Challenger Card */}
          <motion.div
            key={`right_${prompt.right?.name}`}
            className={`geo-hl-side is-right${
              done ? (streak === totalSteps ? " is-hit" : " is-miss") : ""
            }`}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="geo-hl-side-tag">
              Question {Math.min(currentStep + 1, totalSteps)} of {totalSteps}
            </span>
            <h3 className="geo-hl-name">{prompt.right?.name}</h3>
            {prompt.right?.zh && (
              <div className="geo-hl-zh">{prompt.right.zh}</div>
            )}

            {done ? (
              <div className="geo-hl-reveal-wrap">
                {prompt.right?.display && (
                  <div className="geo-hl-value is-revealed">
                    {prompt.right.display}
                  </div>
                )}
                <div
                  className={`geo-hl-verdict-pill ${
                    streak === totalSteps ? "is-higher" : "is-lower"
                  }`}
                >
                  {streak === totalSteps
                    ? "Perfect 4/4! +5,000 pts"
                    : prompt.hl_timed_out
                    ? `Timed out · ${streak}/4 (+${(streak * 1250).toLocaleString()} pts)`
                    : `Eliminated · ${streak}/4 (+${(streak * 1250).toLocaleString()} pts)`}
                </div>
              </div>
            ) : (
              <div className="geo-hl-actions">
                <button
                  type="button"
                  className="geo-hl-btn is-higher pressable"
                  disabled={submittingGuess}
                  onClick={() => void onSubmitStep(1)}
                >
                  <span>▲ {hiLabel}</span>
                </button>
                <button
                  type="button"
                  className="geo-hl-btn is-lower pressable"
                  disabled={submittingGuess}
                  onClick={() => void onSubmitStep(0)}
                >
                  <span>▼ {loLabel}</span>
                </button>
                <div className="geo-hl-prompt-line">
                  than {prompt.left?.name}
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}

      <div className="geo-map-bar">
        {phase === "playing" ? (
          done ? (
            <div className="geo-waiting-row">
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>
                  Waiting for other players to finish (
                  {players.filter((p) => p.has_guessed).length}/{players.length})
                </span>
              </div>
              {isHost && (
                <button
                  type="button"
                  className="practice-tool-btn pressable"
                  onClick={onAdvance}
                  disabled={busy}
                >
                  <Flag size={13} />
                  <span>Reveal Now</span>
                </button>
              )}
            </div>
          ) : (
            <span className="practice-shortcut-hint">
              10s per question · +1,250 pts each · One mistake ends your streak!
            </span>
          )
        ) : (
          <div className="geo-reveal-bar">
            <div className="geo-reveal-fact">
              <strong>
                {prompt.category} Gauntlet Complete!
              </strong>
              <p>Each correct step earned +1,250 pts (max 5,000 pts for 4/4).</p>
            </div>
            {isHost ? (
              <button
                type="button"
                className="deck-save-btn pressable"
                onClick={onAdvance}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>{isLastRound ? "Finish Game" : "Next Round"}</span>
              </button>
            ) : (
              <span className="practice-shortcut-hint">
                Waiting for host…
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function EstimatingSliderCard({
  prompt,
  phase,
  myEstimate,
  reveal,
  players,
  playerId,
  isHost,
  busy,
  submittingGuess,
  isLastRound,
  onSubmitEstimate,
  onAdvance,
}: {
  prompt: NonNullable<GeoGameState["current_prompt"]>;
  phase: GeoGameState["phase"];
  myEstimate?: number;
  reveal: GeoGameState["round_results"];
  players: GeoGameState["players"];
  playerId: string | null;
  isHost: boolean;
  busy: boolean;
  submittingGuess: boolean;
  isLastRound: boolean;
  onSubmitEstimate: (val: number) => Promise<void>;
  onAdvance: () => void;
}) {
  const minVal = prompt.min ?? 0;
  const maxVal = prompt.max ?? 100;
  const stepVal = prompt.step ?? 1;
  const unit = prompt.unit || "";

  const defaultMid = useMemo(() => {
    const raw = (minVal + maxVal) / 2;
    return Math.round((raw - minVal) / stepVal) * stepVal + minVal;
  }, [minVal, maxVal, stepVal]);

  const [value, setValue] = useState<number>(defaultMid);

  useEffect(() => {
    setValue(defaultMid);
  }, [prompt.id, defaultMid]);

  const locked = myEstimate !== undefined;
  const displayVal = locked ? myEstimate! : value;
  const span = Math.max(1e-9, maxVal - minVal);
  const pct = Math.max(0, Math.min(100, ((displayVal - minVal) / span) * 100));

  const formatNum = (n: number) => {
    const formatted = Number.isInteger(n)
      ? n.toLocaleString()
      : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return unit ? `${formatted} ${unit}` : formatted;
  };

  const nudge = (delta: number) => {
    if (locked || phase !== "playing") return;
    setValue((prev) => {
      const next = Math.max(minVal, Math.min(maxVal, prev + delta));
      return Number(next.toFixed(4));
    });
  };

  const isReveal = phase === "reveal" && reveal && reveal.type === "estimating";
  const answerVal = isReveal ? reveal.answer ?? 0 : 0;
  const answerPct = isReveal
    ? Math.max(0, Math.min(100, ((answerVal - minVal) / span) * 100))
    : 0;

  return (
    <div className="geo-trivia-card geo-est-card">
      <div className="geo-trivia-body">
        <span className="geo-trivia-cat">
          <span>📏</span>
          <span>{prompt.category || "Estimating"}</span>
        </span>
        <h2 className="geo-trivia-question">{prompt.question}</h2>

        {!isReveal ? (
          <div className="geo-est-control-box">
            <div className="geo-est-readout">{formatNum(displayVal)}</div>

            <div className="geo-est-slider-row">
              <button
                type="button"
                className="geo-est-nudge pressable"
                disabled={locked || displayVal <= minVal}
                onClick={() => nudge(-stepVal)}
                aria-label="Decrease estimate"
              >
                −
              </button>
              <div className="geo-est-range-wrap">
                <input
                  type="range"
                  className="geo-est-slider"
                  min={minVal}
                  max={maxVal}
                  step={stepVal}
                  value={displayVal}
                  disabled={locked || phase !== "playing"}
                  onChange={(e) => setValue(Number(e.target.value))}
                  style={{
                    background: `linear-gradient(90deg, var(--accent) ${pct}%, color-mix(in srgb, var(--ink-primary) 14%, transparent) ${pct}%)`,
                  }}
                />
                <div className="geo-est-bounds">
                  <span>{formatNum(minVal)}</span>
                  <span>{formatNum(maxVal)}</span>
                </div>
              </div>
              <button
                type="button"
                className="geo-est-nudge pressable"
                disabled={locked || displayVal >= maxVal}
                onClick={() => nudge(stepVal)}
                aria-label="Increase estimate"
              >
                +
              </button>
            </div>
          </div>
        ) : (
          <div className="geo-est-reveal-box">
            <div className="geo-est-answer-hero">
              <span className="geo-est-answer-label">Exact Answer</span>
              <strong>{formatNum(answerVal)}</strong>
            </div>

            {/* Visual Scale with Target Pin + All Player Pins */}
            <div className="geo-est-scale-wrap">
              <div className="geo-est-scale-track">
                {/* Target marker */}
                <div
                  className="geo-est-pin is-target"
                  style={{ left: `${answerPct}%` }}
                  title={`Answer: ${formatNum(answerVal)}`}
                >
                  <span className="geo-est-pin-dot" />
                </div>

                {/* Player markers */}
                {reveal.guesses.map((g) => {
                  const gp = Math.max(
                    0,
                    Math.min(
                      100,
                      (((g.estimate_value ?? minVal) - minVal) / span) * 100
                    )
                  );
                  return (
                    <div
                      key={g.player_id}
                      className={`geo-est-pin is-player${
                        g.player_id === playerId ? " is-me" : ""
                      }`}
                      style={{ left: `${gp}%` }}
                      title={`${g.name}: ${formatNum(g.estimate_value ?? 0)}`}
                    >
                      <span
                        className="geo-est-pin-dot"
                        style={{ background: g.color }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="geo-est-bounds">
                <span>{formatNum(minVal)}</span>
                <span>{formatNum(maxVal)}</span>
              </div>
            </div>

            <div className="geo-est-guesses-list">
              {reveal.guesses.map((g) => (
                <div key={g.player_id} className="geo-est-guess-row">
                  <span
                    className="geo-player-dot"
                    style={{ background: g.color }}
                  />
                  <span className="geo-est-guess-name">{g.name}</span>
                  <span className="geo-est-guess-val">
                    {formatNum(g.estimate_value ?? 0)}
                  </span>
                  <span className="geo-est-guess-diff">
                    {g.diff === 0 ? "Exact!" : `off by ${formatNum(g.diff ?? 0)}`}
                  </span>
                  <strong className="geo-est-guess-pts">
                    +{g.points.toLocaleString()}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="geo-map-bar">
        {phase === "playing" ? (
          locked ? (
            <div className="geo-waiting-row">
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>
                  Locked in {formatNum(myEstimate!)}! Waiting for others (
                  {players.filter((p) => p.has_guessed).length}/{players.length})
                </span>
              </div>
              {isHost && (
                <button
                  type="button"
                  className="practice-tool-btn pressable"
                  onClick={onAdvance}
                  disabled={busy}
                >
                  <Flag size={13} />
                  <span>Reveal Now</span>
                </button>
              )}
            </div>
          ) : (
            <div className="geo-action-row">
              <span className="practice-shortcut-hint">
                Slide to your best estimate — closer scores up to 5,000 pts
              </span>
              <button
                type="button"
                className="deck-save-btn pressable"
                disabled={submittingGuess}
                onClick={() => void onSubmitEstimate(value)}
              >
                {submittingGuess ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Check size={14} strokeWidth={2.5} />
                )}
                <span>Lock In Estimate</span>
              </button>
            </div>
          )
        ) : reveal ? (
          <div className="geo-reveal-bar">
            <div className="geo-reveal-fact">
              <strong>Answer: {formatNum(answerVal)}</strong>
              {reveal.fact && <p>{reveal.fact}</p>}
            </div>
            {isHost ? (
              <button
                type="button"
                className="deck-save-btn pressable"
                onClick={onAdvance}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>{isLastRound ? "Finish Game" : "Next Round"}</span>
              </button>
            ) : (
              <span className="practice-shortcut-hint">
                Waiting for host…
              </span>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}


function RankItCard({
  prompt,
  phase,
  myOrder,
  reveal,
  players,
  playerId,
  isHost,
  busy,
  submittingGuess,
  isLastRound,
  onSubmitOrder,
  onAdvance,
}: {
  prompt: NonNullable<GeoGameState["current_prompt"]>;
  phase: GeoGameState["phase"];
  myOrder?: string[];
  reveal: GeoGameState["round_results"];
  players: GeoGameState["players"];
  playerId: string | null;
  isHost: boolean;
  busy: boolean;
  submittingGuess: boolean;
  isLastRound: boolean;
  onSubmitOrder: (order: string[]) => Promise<void>;
  onAdvance: () => void;
}) {
  const initialItems = prompt.items || [];
  const [orderIds, setOrderIds] = useState<string[]>(() =>
    initialItems.map((it) => it.id)
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  useEffect(() => {
    setOrderIds((prompt.items || []).map((it) => it.id));
    setSelectedId(null);
    setDraggingId(null);
  }, [prompt.id]);

  const locked = Boolean(myOrder && myOrder.length > 0);
  const isReveal = phase === "reveal" && reveal && reveal.type === "rank_it";

  const displayItems = useMemo(() => {
    const byId = Object.fromEntries(initialItems.map((it) => [it.id, it]));
    const activeIds = locked && myOrder ? myOrder : orderIds;
    const resolved = activeIds.map((id) => byId[id]).filter(Boolean);
    return resolved.length === initialItems.length ? resolved : initialItems;
  }, [locked, myOrder, initialItems, orderIds]);

  const moveIndex = (fromIdx: number, toIdx: number) => {
    if (locked || phase !== "playing") return;
    if (toIdx < 0 || toIdx >= orderIds.length) return;
    setOrderIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
    setSelectedId(null);
  };

  const handleTapSwap = (id: string) => {
    if (locked || phase !== "playing") return;
    if (!selectedId) {
      setSelectedId(id);
      return;
    }
    if (selectedId === id) {
      setSelectedId(null);
      return;
    }
    setOrderIds((prev) => {
      const next = [...prev];
      const i1 = next.indexOf(selectedId);
      const i2 = next.indexOf(id);
      if (i1 >= 0 && i2 >= 0) {
        [next[i1], next[i2]] = [next[i2], next[i1]];
      }
      return next;
    });
    setSelectedId(null);
  };

  const handleDropOn = (targetId: string) => {
    if (!draggingId || draggingId === targetId || locked || phase !== "playing") {
      setDraggingId(null);
      return;
    }
    setOrderIds((prev) => {
      const next = [...prev];
      const fromIdx = next.indexOf(draggingId);
      const toIdx = next.indexOf(targetId);
      if (fromIdx >= 0 && toIdx >= 0) {
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
      }
      return next;
    });
    setDraggingId(null);
    setSelectedId(null);
  };

  const myReveal = isReveal
    ? reveal.guesses.find((g) => g.player_id === playerId)
    : null;

  return (
    <div className="geo-trivia-card geo-rank-card">
      <div className="geo-trivia-body">
        <span className="geo-trivia-cat">
          <span>📊</span>
          <span>{prompt.category || "Rank It!"}</span>
        </span>
        <h2 className="geo-trivia-question">{prompt.prompt}</h2>

        <div className="geo-rank-axis-label">
          ↑ {prompt.top_label || "First"}
        </div>

        {!isReveal ? (
          <div className="geo-rank-list">
            {displayItems.map((it, idx) => {
              const isPicked = selectedId === it.id;
              return (
                <motion.div
                  key={it.id}
                  layout
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  draggable={!locked && phase === "playing"}
                  onDragStart={() => setDraggingId(it.id)}
                  onDragOver={(e) => {
                    if (!locked && phase === "playing") e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropOn(it.id);
                  }}
                  onDragEnd={() => setDraggingId(null)}
                  className={`geo-rank-item${isPicked ? " is-selected" : ""}${
                    locked ? " is-locked" : ""
                  }`}
                  onClick={() => handleTapSwap(it.id)}
                >
                  <span className="geo-rank-slot">#{idx + 1}</span>
                  {!locked && (
                    <GripVertical
                      size={16}
                      className="geo-rank-grip"
                      aria-hidden="true"
                    />
                  )}
                  <div className="geo-rank-text">
                    <strong>{it.name}</strong>
                    {it.zh && <span className="geo-rank-zh">{it.zh}</span>}
                  </div>
                  {!locked && (
                    <div
                      className="geo-rank-arrows"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="geo-rank-arrow-btn pressable"
                        disabled={idx === 0}
                        onClick={() => moveIndex(idx, idx - 1)}
                        aria-label={`Move ${it.name} up`}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        type="button"
                        className="geo-rank-arrow-btn pressable"
                        disabled={idx === displayItems.length - 1}
                        onClick={() => moveIndex(idx, idx + 1)}
                        aria-label={`Move ${it.name} down`}
                      >
                        <ArrowDown size={14} />
                      </button>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>
        ) : (
          <div className="geo-rank-list">
            {(reveal.correct_items || []).map((it, idx) => {
              const myAtSlot = myReveal?.order?.[idx];
              const hit = myAtSlot === it.id;
              return (
                <div
                  key={it.id}
                  className={`geo-rank-item is-reveal${
                    myReveal ? (hit ? " is-hit" : " is-miss") : ""
                  }`}
                >
                  <span className="geo-rank-slot">#{idx + 1}</span>
                  <div className="geo-rank-text">
                    <strong>{it.name}</strong>
                    {it.zh && <span className="geo-rank-zh">{it.zh}</span>}
                  </div>
                  <span className="geo-rank-stat-pill">{it.stat}</span>
                  {myReveal &&
                    (hit ? (
                      <Check
                        size={16}
                        strokeWidth={2.6}
                        style={{ color: "#22c55e", flexShrink: 0 }}
                      />
                    ) : (
                      <X
                        size={16}
                        strokeWidth={2.6}
                        style={{ color: "#ff453a", flexShrink: 0 }}
                      />
                    ))}
                </div>
              );
            })}
          </div>
        )}

        <div className="geo-rank-axis-label">
          ↓ {prompt.bottom_label || "Last"}
        </div>
      </div>

      <div className="geo-map-bar">
        {phase === "playing" ? (
          locked ? (
            <div className="geo-waiting-row">
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>
                  Order locked! Waiting for other players (
                  {players.filter((p) => p.has_guessed).length}/{players.length})
                </span>
              </div>
              {isHost && (
                <button
                  type="button"
                  className="practice-tool-btn pressable"
                  onClick={onAdvance}
                  disabled={busy}
                >
                  <Flag size={13} />
                  <span>Reveal Now</span>
                </button>
              )}
            </div>
          ) : (
            <div className="geo-action-row">
              <span className="practice-shortcut-hint">
                Drag, use arrows, or tap two items to swap · 1,250 pts per right slot
              </span>
              <button
                type="button"
                className="deck-save-btn pressable"
                disabled={submittingGuess || displayItems.length < 4}
                onClick={() => void onSubmitOrder(displayItems.map((x) => x.id))}
              >
                {submittingGuess ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Check size={14} strokeWidth={2.5} />
                )}
                <span>Lock In Order</span>
              </button>
            </div>
          )
        ) : reveal ? (
          <div className="geo-reveal-bar">
            <div className="geo-reveal-fact">
              <strong>
                {myReveal
                  ? `You placed ${myReveal.correct_slots ?? 0}/4 in the exact spot (+${myReveal.points.toLocaleString()} pts)`
                  : "Correct Ranking"}
              </strong>
              {reveal.fact && <p>{reveal.fact}</p>}
            </div>
            {isHost ? (
              <button
                type="button"
                className="deck-save-btn pressable"
                onClick={onAdvance}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>{isLastRound ? "Finish Game" : "Next Round"}</span>
              </button>
            ) : (
              <span className="practice-shortcut-hint">
                Waiting for host…
              </span>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DoubleOrNothingCard({
  prompt,
  phase,
  myGuess,
  reveal,
  players,
  playerId,
  isHost,
  busy,
  submittingGuess,
  isLastRound,
  onLockWager,
  onSubmitChoice,
  onAdvance,
}: {
  prompt: NonNullable<GeoGameState["current_prompt"]>;
  phase: GeoGameState["phase"];
  myGuess: GeoGameState["my_guess"];
  reveal: GeoGameState["round_results"];
  players: GeoGameState["players"];
  playerId: string | null;
  isHost: boolean;
  busy: boolean;
  submittingGuess: boolean;
  isLastRound: boolean;
  onLockWager: (wager: number) => Promise<void>;
  onSubmitChoice: (choiceIdx: number) => Promise<void>;
  onAdvance: () => void;
}) {
  const minW = prompt.min_wager ?? 500;
  const maxW = prompt.max_wager ?? 5000;
  const stepW = prompt.wager_step ?? 500;
  const [wagerDraft, setWagerDraft] = useState(2500);
  const [choiceDraft, setChoiceDraft] = useState<number | null>(null);

  useEffect(() => {
    setWagerDraft(2500);
    setChoiceDraft(null);
  }, [prompt.id]);

  const wagerLocked = Boolean(prompt.wager_locked);
  const activeWager = prompt.my_wager ?? wagerDraft;
  const answerDone = Boolean(myGuess?.done);
  const isReveal =
    phase === "reveal" && reveal && reveal.type === "double_or_nothing";
  const pct = ((wagerDraft - minW) / Math.max(1, maxW - minW)) * 100;

  return (
    <div className="geo-trivia-card geo-don-card">
      <div className="geo-trivia-body">
        <div className="geo-don-head-row">
          <span className="geo-trivia-cat">
            <span>🎲</span>
            <span>Double or Nothing · {prompt.category || "Trivia"}</span>
          </span>
          {(wagerLocked || isReveal) && prompt.my_wager && (
            <span className="geo-don-stake-pill">
              At Stake: ±{prompt.my_wager.toLocaleString()} pts
            </span>
          )}
        </div>

        {/* STAGE 1: Place Wager BEFORE seeing the question */}
        {!wagerLocked && !isReveal ? (
          <div className="geo-don-wager-box">
            <h2 className="geo-trivia-question" style={{ textAlign: "center" }}>
              How confident are you in <strong>{prompt.category || "this topic"}</strong>?
            </h2>
            <p className="geo-don-sub">
              Get it right to win your bet. Miss and you <strong>lose</strong> it!
            </p>

            <div className="geo-don-amount">
              ±{wagerDraft.toLocaleString()} pts
            </div>

            <div className="geo-est-range-wrap" style={{ width: "100%", maxWidth: 420 }}>
              <input
                type="range"
                className="geo-est-slider"
                min={minW}
                max={maxW}
                step={stepW}
                value={wagerDraft}
                onChange={(e) => setWagerDraft(Number(e.target.value))}
                style={{
                  background: `linear-gradient(90deg, #f59e0b ${pct}%, color-mix(in srgb, var(--ink-primary) 14%, transparent) ${pct}%)`,
                }}
              />
              <div className="geo-est-bounds">
                <span>{minW.toLocaleString()} pts</span>
                <span>{maxW.toLocaleString()} pts</span>
              </div>
            </div>

            <div className="geo-don-presets">
              {[1000, 2500, 5000].map((val) => (
                <button
                  key={val}
                  type="button"
                  className={`geo-mini-chip pressable${
                    wagerDraft === val ? " active" : ""
                  }`}
                  onClick={() => setWagerDraft(val)}
                >
                  {val === 5000 ? "🔥 ALL IN (5,000)" : `${val.toLocaleString()} pts`}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="practice-hero-btn pressable"
              style={{ maxWidth: 300, marginTop: "0.4rem" }}
              disabled={submittingGuess}
              onClick={() => void onLockWager(activeWager)}
            >
              {submittingGuess ? (
                <Loader2 size={16} className="spin" />
              ) : (
                <Check size={16} strokeWidth={2.5} />
              )}
              <span>Lock Bet &amp; Reveal Question</span>
            </button>
          </div>
        ) : (
          /* STAGE 2 & 3: Question + 4 Choices (and Reveal) */
          <>
            <h2 className="geo-trivia-question">
              {prompt.question || reveal?.question}
            </h2>
            <div className="geo-trivia-options">
              {(prompt.options || reveal?.options || []).map((opt, idx) => {
                const lockedIdx = myGuess?.choice_index;
                const isSelected =
                  phase === "playing"
                    ? lockedIdx !== undefined && lockedIdx !== null
                      ? lockedIdx === idx
                      : choiceDraft === idx
                    : false;
                const isCorrectOpt = isReveal && reveal.correct_index === idx;
                const pickers = isReveal
                  ? reveal.guesses.filter((g) => g.choice_index === idx)
                  : [];
                const myWrongPick =
                  isReveal &&
                  !isCorrectOpt &&
                  pickers.some((g) => g.player_id === playerId);

                return (
                  <button
                    key={idx}
                    type="button"
                    className={`geo-trivia-opt pressable${
                      isSelected ? " selected" : ""
                    }${isCorrectOpt ? " correct" : ""}${
                      myWrongPick ? " wrong" : ""
                    }`}
                    disabled={phase !== "playing" || answerDone}
                    onClick={() => setChoiceDraft(idx)}
                  >
                    <span className="geo-opt-letter">{CHOICE_LETTERS[idx]}</span>
                    <span className="geo-opt-text">{opt}</span>
                    {isCorrectOpt && (
                      <Check
                        size={16}
                        strokeWidth={2.6}
                        style={{ color: "var(--green)" }}
                      />
                    )}
                    {myWrongPick && (
                      <X
                        size={16}
                        strokeWidth={2.6}
                        style={{ color: "#ff453a" }}
                      />
                    )}
                    {pickers.length > 0 && (
                      <span className="geo-opt-pickers">
                        {pickers.map((p) => (
                          <span
                            key={p.player_id}
                            className="geo-player-dot"
                            style={{ background: p.color }}
                            title={`${p.name} (Bet ${(p.wager ?? 0).toLocaleString()})`}
                          />
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      <div className="geo-map-bar">
        {phase === "playing" ? (
          !wagerLocked ? (
            <span className="practice-shortcut-hint">
              Lock in your wager above to see the question
            </span>
          ) : answerDone ? (
            <div className="geo-waiting-row">
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>
                  Answer locked! Waiting for others (
                  {players.filter((p) => p.has_guessed).length}/{players.length})
                </span>
              </div>
              {isHost && (
                <button
                  type="button"
                  className="practice-tool-btn pressable"
                  onClick={onAdvance}
                  disabled={busy}
                >
                  <Flag size={13} />
                  <span>Reveal Now</span>
                </button>
              )}
            </div>
          ) : (
            <div className="geo-action-row">
              <span className="practice-shortcut-hint">
                Betting ±{(prompt.my_wager ?? 0).toLocaleString()} pts — pick carefully!
              </span>
              <button
                type="button"
                className="deck-save-btn pressable"
                disabled={choiceDraft === null || submittingGuess}
                onClick={() =>
                  choiceDraft !== null && void onSubmitChoice(choiceDraft)
                }
              >
                {submittingGuess ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Check size={14} strokeWidth={2.5} />
                )}
                <span>Lock In Answer</span>
              </button>
            </div>
          )
        ) : reveal ? (
          <div className="geo-reveal-bar">
            <div className="geo-reveal-fact">
              <strong>
                Answer: {(reveal.options || [])[reveal.correct_index ?? 0]}
              </strong>
              {reveal.fact && <p>{reveal.fact}</p>}
            </div>
            {isHost ? (
              <button
                type="button"
                className="deck-save-btn pressable"
                onClick={onAdvance}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>{isLastRound ? "Finish Game" : "Next Round"}</span>
              </button>
            ) : (
              <span className="practice-shortcut-hint">
                Waiting for host…
              </span>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}


function RealOrBsGauntletCard({
  prompt,
  phase,
  reveal,
  players,
  isHost,
  busy,
  submittingGuess,
  isLastRound,
  onSubmitStep,
  onAdvance,
}: {
  prompt: NonNullable<GeoGameState["current_prompt"]>;
  phase: GeoGameState["phase"];
  reveal: GeoGameState["round_results"];
  players: GeoGameState["players"];
  isHost: boolean;
  busy: boolean;
  submittingGuess: boolean;
  isLastRound: boolean;
  onSubmitStep: (choice: -1 | 0 | 1) => Promise<void>;
  onAdvance: () => void;
}) {
  const stepSeconds = prompt.hl_step_seconds ?? 10;
  const totalSteps = prompt.hl_total_steps ?? 4;
  const currentStep = prompt.hl_step ?? 0;
  const streak = prompt.hl_streak ?? 0;
  const done = Boolean(prompt.hl_done) || phase === "reveal";

  const [barPct, setBarPct] = useState(100);
  const [secsLeft, setSecsLeft] = useState(stepSeconds);
  const timedOutStepRef = useRef<string | null>(null);
  const onSubmitRef = useRef(onSubmitStep);
  onSubmitRef.current = onSubmitStep;

  const stepKey = `${prompt.id}_${currentStep}`;

  useEffect(() => {
    if (done || phase !== "playing") return;
    setBarPct(100);
    setSecsLeft(stepSeconds);
    const startTs = performance.now();
    const durationMs = stepSeconds * 1000;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTs;
      const rem = Math.max(0, durationMs - elapsed);
      setBarPct((rem / durationMs) * 100);
      setSecsLeft(Math.ceil(rem / 1000));
      if (rem <= 0) {
        if (timedOutStepRef.current !== stepKey) {
          timedOutStepRef.current = stepKey;
          void onSubmitRef.current(-1);
        }
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [stepKey, done, phase, stepSeconds]);

  const isReveal = phase === "reveal" && reveal && reveal.type === "real_or_bs";
  const urgent = barPct <= 30;
  const warn = barPct > 30 && barPct <= 55;

  return (
    <div className="geo-trivia-card geo-hl-card">
      {phase === "playing" && !done && (
        <div className="geo-hl-timer-wrap">
          <div className="geo-hl-timer-track">
            <div
              className={`geo-hl-timer-fill${
                urgent ? " urgent" : warn ? " warn" : ""
              }`}
              style={{ width: `${barPct}%` }}
            />
          </div>
          <span
            className={`geo-hl-timer-secs${
              urgent ? " urgent" : warn ? " warn" : ""
            }`}
          >
            {secsLeft}s
          </span>
        </div>
      )}

      <div className="geo-hl-header">
        <span className="geo-trivia-cat">
          <span>🤯</span>
          <span>Real or BS? · {prompt.category || "China"}</span>
        </span>
        <div className="geo-hl-steps-bar" aria-label="Streak progress">
          {Array.from({ length: totalSteps }, (_, idx) => {
            const passed = idx < streak;
            const failed =
              prompt.hl_failed_step !== null &&
              prompt.hl_failed_step !== undefined &&
              idx === prompt.hl_failed_step;
            const active = !done && idx === currentStep;
            return (
              <span
                key={idx}
                className={`geo-hl-step-dot${passed ? " is-passed" : ""}${
                  failed ? " is-failed" : ""
                }${active ? " is-active" : ""}`}
              >
                {passed ? (
                  <Check size={11} strokeWidth={3} />
                ) : failed ? (
                  <X size={11} strokeWidth={3} />
                ) : (
                  idx + 1
                )}
              </span>
            );
          })}
          <span className="geo-hl-score-chip">
            +{(streak * 1250).toLocaleString()} pts
          </span>
        </div>
      </div>

      {prompt.hl_last_reveal && !isReveal && (
        <div
          className={`geo-hl-step-toast ${
            prompt.hl_last_reveal.correct ? "is-ok" : "is-fail"
          }`}
        >
          {prompt.hl_last_reveal.correct ? (
            <>
              <Check size={14} strokeWidth={2.6} />
              <span>
                <strong>+1,250 pts!</strong>{" "}
                {prompt.hl_last_reveal.is_real ? "REAL" : "TOTAL BS"} —{" "}
                {prompt.hl_last_reveal.fact}
              </span>
            </>
          ) : (
            <>
              <X size={14} strokeWidth={2.6} />
              <span>
                {prompt.hl_last_reveal.timed_out ? "Time's up! " : "Out! "}
                That was{" "}
                <strong>
                  {prompt.hl_last_reveal.is_real ? "REAL" : "TOTAL BS"}
                </strong>
                . {prompt.hl_last_reveal.fact}
              </span>
            </>
          )}
        </div>
      )}

      {isReveal && reveal.statements ? (
        <div className="geo-rbs-reveal-list">
          {reveal.statements.map((s, idx) => (
            <div key={idx} className="geo-rbs-reveal-item">
              <div className="geo-rbs-reveal-top">
                <strong>
                  #{idx + 1} {s.statement}
                </strong>
                <span
                  className={`geo-rbs-badge ${
                    s.is_real ? "is-real" : "is-bs"
                  }`}
                >
                  {s.is_real ? "REAL" : "TOTAL BS"}
                </span>
              </div>
              {s.fact && <p className="geo-rbs-reveal-fact">{s.fact}</p>}
            </div>
          ))}
        </div>
      ) : (
        <div className="geo-rbs-stage">
          <span className="geo-hl-side-tag">
            Statement {Math.min(currentStep + 1, totalSteps)} of {totalSteps}
          </span>
          <motion.p
            key={stepKey}
            className="geo-rbs-statement"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24 }}
          >
            “{prompt.statement}”
          </motion.p>

          {done ? (
            <div
              className={`geo-hl-verdict-pill ${
                streak === totalSteps ? "is-higher" : "is-lower"
              }`}
            >
              {streak === totalSteps
                ? "Perfect 4/4! +5,000 pts"
                : prompt.hl_timed_out
                ? `Timed out · ${streak}/4 (+${(streak * 1250).toLocaleString()} pts)`
                : `Eliminated · ${streak}/4 (+${(streak * 1250).toLocaleString()} pts)`}
            </div>
          ) : (
            <div className="geo-rbs-btn-row">
              <button
                type="button"
                className="geo-hl-btn is-higher pressable"
                disabled={submittingGuess}
                onClick={() => void onSubmitStep(1)}
              >
                <span>✅ REAL</span>
              </button>
              <button
                type="button"
                className="geo-hl-btn is-lower pressable"
                disabled={submittingGuess}
                onClick={() => void onSubmitStep(0)}
              >
                <span>🤥 TOTAL BS</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div className="geo-map-bar">
        {phase === "playing" ? (
          done ? (
            <div className="geo-waiting-row">
              <div className="discover-loading-pill">
                <Loader2 size={14} className="spin" />
                <span>
                  Waiting for other players to finish (
                  {players.filter((p) => p.has_guessed).length}/{players.length})
                </span>
              </div>
              {isHost && (
                <button
                  type="button"
                  className="practice-tool-btn pressable"
                  onClick={onAdvance}
                  disabled={busy}
                >
                  <Flag size={13} />
                  <span>Reveal Now</span>
                </button>
              )}
            </div>
          ) : (
            <span className="practice-shortcut-hint">
              10s per statement · +1,250 pts each · One mistake ends your streak!
            </span>
          )
        ) : (
          <div className="geo-reveal-bar">
            <div className="geo-reveal-fact">
              <strong>Real or BS Gauntlet Complete!</strong>
              <p>Each correct call earned +1,250 pts (max 5,000 pts for 4/4).</p>
            </div>
            {isHost ? (
              <button
                type="button"
                className="deck-save-btn pressable"
                onClick={onAdvance}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>{isLastRound ? "Finish Game" : "Next Round"}</span>
              </button>
            ) : (
              <span className="practice-shortcut-hint">
                Waiting for host…
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
