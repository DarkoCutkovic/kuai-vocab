import React, { useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  RotateCcw,
  FastForward,
  Rewind,
  Maximize2,
  Minimize2,
  Video,
  ExternalLink,
} from "lucide-react";

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
    __ytApiPromise?: Promise<any>;
  }
}

function loadYouTubeApi(): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("No window"));
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (window.__ytApiPromise) return window.__ytApiPromise;

  window.__ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve(window.YT);
    };
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  return window.__ytApiPromise;
}

interface YouTubeGeoPlayerProps {
  youtubeId: string;
  startSec: number;
  durationSec?: number;
  isReveal: boolean;
  revealedLabel?: string;
}

export const YouTubeGeoPlayer: React.FC<YouTubeGeoPlayerProps> = ({
  youtubeId,
  startSec,
  durationSec = 600,
  isReveal,
  revealedLabel,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<any>(null);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsReady(false);
    setLoadError(null);

    loadYouTubeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;
        // Clear previous mount node cleanly
        hostRef.current.innerHTML = "";
        const mountEl = document.createElement("div");
        hostRef.current.appendChild(mountEl);

        const player = new YT.Player(mountEl, {
          videoId: youtubeId,
          playerVars: {
            autoplay: 1,
            mute: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            start: Math.max(0, Math.floor(startSec)),
            origin: window.location.origin,
          },
          events: {
            onReady: (ev: any) => {
              if (cancelled) return;
              setIsReady(true);
              try {
                ev.target.mute();
                ev.target.seekTo(Math.max(0, Math.floor(startSec)), true);
                ev.target.playVideo();
                setIsPlaying(true);
                setIsMuted(true);
              } catch {
                // ignore
              }
            },
            onStateChange: (ev: any) => {
              if (cancelled) return;
              // 1 = playing, 2 = paused, 0 = ended
              if (ev.data === 1) setIsPlaying(true);
              else if (ev.data === 2) setIsPlaying(false);
              else if (ev.data === 0) {
                // Loop back to startSec if video ends
                try {
                  ev.target.seekTo(Math.max(0, Math.floor(startSec)), true);
                  ev.target.playVideo();
                } catch {
                  // ignore
                }
              }
            },
            onError: () => {
              if (cancelled) return;
              setLoadError("This video couldn't be embedded right now.");
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) setLoadError("Could not load YouTube player.");
      });

    return () => {
      cancelled = true;
      try {
        playerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      playerRef.current = null;
    };
  }, [youtubeId, startSec]);

  const togglePlay = () => {
    const p = playerRef.current;
    if (!p || !isReady) return;
    try {
      if (isPlaying) {
        p.pauseVideo();
        setIsPlaying(false);
      } else {
        p.playVideo();
        setIsPlaying(true);
      }
    } catch {
      // ignore
    }
  };

  const toggleMute = () => {
    const p = playerRef.current;
    if (!p || !isReady) return;
    try {
      if (isMuted) {
        p.unMute();
        setIsMuted(false);
      } else {
        p.mute();
        setIsMuted(true);
      }
    } catch {
      // ignore
    }
  };

  const seekBy = (delta: number) => {
    const p = playerRef.current;
    if (!p || !isReady) return;
    try {
      const cur = Number(p.getCurrentTime?.() || startSec);
      const next = Math.max(0, Math.min(Math.max(durationSec - 5, startSec), cur + delta));
      p.seekTo(next, true);
    } catch {
      // ignore
    }
  };

  const resetStart = () => {
    const p = playerRef.current;
    if (!p || !isReady) return;
    try {
      p.seekTo(Math.max(0, Math.floor(startSec)), true);
      p.playVideo();
      setIsPlaying(true);
    } catch {
      // ignore
    }
  };

  return (
    <div className={`geo-yt-card${expanded ? " expanded" : ""}`}>
      <div className="geo-yt-header">
        <span className="geo-yt-badge">
          <Video size={13} />
          {isReveal && revealedLabel ? revealedLabel : "Street Video · Where in China?"}
        </span>
        <div className="geo-yt-header-actions">
          {isReveal && (
            <a
              className="geo-yt-icon-btn"
              href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeId)}&t=${Math.floor(startSec)}s`}
              target="_blank"
              rel="noopener noreferrer"
              title="Open on YouTube"
            >
              <ExternalLink size={13} />
            </a>
          )}
          <button
            type="button"
            className="geo-yt-icon-btn"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? "Shrink video" : "Expand video"}
          >
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      <div className="geo-yt-viewport">
        {/* Slight scale crops out YouTube's top title bar & bottom watermark */}
        <div ref={hostRef} className="geo-yt-iframe-host" />
        {/* Anti-spoiler shield blocks hover/click on YouTube iframe */}
        <div className="geo-yt-shield" onClick={togglePlay} />
        {!isReady && !loadError && (
          <div className="geo-yt-loading">Loading street video…</div>
        )}
        {loadError && <div className="geo-yt-loading">{loadError}</div>}
      </div>

      <div className="geo-yt-controls">
        <button
          type="button"
          className="geo-yt-ctrl-btn"
          onClick={togglePlay}
          disabled={!isReady}
          title={isPlaying ? "Pause" : "Play"}
        >
          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button
          type="button"
          className="geo-yt-ctrl-btn"
          onClick={() => seekBy(-10)}
          disabled={!isReady}
          title="Back 10s"
        >
          <Rewind size={14} />
        </button>
        <button
          type="button"
          className="geo-yt-ctrl-btn"
          onClick={() => seekBy(15)}
          disabled={!isReady}
          title="Forward 15s"
        >
          <FastForward size={14} />
        </button>
        <button
          type="button"
          className="geo-yt-ctrl-btn"
          onClick={resetStart}
          disabled={!isReady}
          title="Jump to start"
        >
          <RotateCcw size={13} />
        </button>
        <button
          type="button"
          className={`geo-yt-ctrl-btn${!isMuted ? " active" : ""}`}
          onClick={toggleMute}
          disabled={!isReady}
          title={isMuted ? "Unmute street audio" : "Mute"}
        >
          {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          <span>{isMuted ? "Unmute" : "Sound"}</span>
        </button>
      </div>
    </div>
  );
};
