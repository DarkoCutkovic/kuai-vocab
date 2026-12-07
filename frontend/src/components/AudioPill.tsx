import { Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mediaUrl } from "../api";

// Single shared active audio reference so two pills never talk over each other
let activeAudio: HTMLAudioElement | null = null;
let activeStopCb: (() => void) | null = null;

interface AudioPillProps {
  filename: string;
  label: string;
}

export function AudioPill({ filename, label }: AudioPillProps) {
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current && audioRef.current === activeAudio) {
        audioRef.current.pause();
        activeAudio = null;
        activeStopCb = null;
      }
    };
  }, []);

  if (!filename) return null;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (playing && audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setPlaying(false);
      activeAudio = null;
      activeStopCb = null;
      return;
    }

    if (activeAudio && activeStopCb) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeStopCb();
    }

    const audio = new Audio(mediaUrl(filename));
    audioRef.current = audio;
    activeAudio = audio;
    activeStopCb = () => setPlaying(false);

    audio.onended = () => {
      setPlaying(false);
      if (activeAudio === audio) {
        activeAudio = null;
        activeStopCb = null;
      }
    };
    audio.onerror = () => {
      setPlaying(false);
    };

    setPlaying(true);
    audio.play().catch(() => setPlaying(false));
  };

  return (
    <button
      type="button"
      className={`audio-pill pressable${playing ? " playing" : ""}`}
      onClick={handleClick}
      aria-label={`Play ${label} audio`}
    >
      <Volume2 size={13} strokeWidth={2.2} />
      <span>{label}</span>
    </button>
  );
}
