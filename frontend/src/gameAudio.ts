/**
 * Clash-style ragebaiting & corny taunting emotes with synthesized Web Audio API sound effects.
 * Zero external audio files needed — instant playback on every browser.
 */

export interface TauntEmote {
  id: string;
  emoji: string;
  label: string;
  caption: string;
  accent: string;
}

export const TAUNT_EMOTES: readonly TauntEmote[] = [
  // Quick-bar top 4
  {
    id: "heheheha",
    emoji: "👑",
    label: "Heheheha",
    caption: "HE HE HE HA! 👑",
    accent: "#f59e0b",
  },
  {
    id: "clown",
    emoji: "🤡",
    label: "Clown",
    caption: "Honk honk! Absolute circus 🤡",
    accent: "#ff453a",
  },
  {
    id: "goodjob",
    emoji: "😘",
    label: "Good Job",
    caption: "Good job! 😘",
    accent: "#ec4899",
  },
  {
    id: "crying",
    emoji: "😭",
    label: "Cry More",
    caption: "Cry about it 😭",
    accent: "#38bdf8",
  },
  // Expanded provocative drawer ("More")
  {
    id: "gpsbroken",
    emoji: "🧭",
    label: "GPS Broken",
    caption: "Is your GPS broken?! 🧭",
    accent: "#f97316",
  },
  {
    id: "blindfold",
    emoji: "🙈",
    label: "Blindfolded",
    caption: "Playing blindfolded? 🙈",
    accent: "#eab308",
  },
  {
    id: "wrongplanet",
    emoji: "🪐",
    label: "Wrong Planet",
    caption: "Bro picked the wrong planet 🪐",
    accent: "#8b5cf6",
  },
  {
    id: "holdthisl",
    emoji: "💀",
    label: "Hold This L",
    caption: "Here, hold this massive L 💀",
    accent: "#ef4444",
  },
  {
    id: "npc",
    emoji: "🤖",
    label: "NPC Move",
    caption: "Certified NPC behavior 🤖",
    accent: "#06b6d4",
  },
  {
    id: "rentfree",
    emoji: "🏠",
    label: "Rent Free",
    caption: "Living in your head rent free 🏠",
    accent: "#10b981",
  },
  {
    id: "tutorial",
    emoji: "🎓",
    label: "Tutorial?",
    caption: "Did you skip the tutorial? 🎓",
    accent: "#3b82f6",
  },
  {
    id: "choked",
    emoji: "🫠",
    label: "Choked",
    caption: "Generational choke job 🫠",
    accent: "#f43f5e",
  },
  {
    id: "freeelo",
    emoji: "🎁",
    label: "Free Points",
    caption: "Thanks for the free points 🎁",
    accent: "#22c55e",
  },
  {
    id: "uninstall",
    emoji: "🗑️",
    label: "Close Tab",
    caption: "Might be time to close the tab 🗑️",
    accent: "#64748b",
  },
  {
    id: "carry",
    emoji: "🎒",
    label: "Backpack",
    caption: "My back hurts carrying this room 🎒",
    accent: "#d946ef",
  },
  {
    id: "sideeye",
    emoji: "😒",
    label: "Side Eye",
    caption: "Criminal offensive side eye 😒",
    accent: "#a855f7",
  },
  {
    id: "soclose",
    emoji: "🤏",
    label: "So Close",
    caption: "Sooo close… NOT! 🤏",
    accent: "#a855f7",
  },
  {
    id: "bigbrain",
    emoji: "🧠",
    label: "200 IQ",
    caption: "200 IQ diff 🧠",
    accent: "#30d158",
  },
  {
    id: "tooeasy",
    emoji: "🥱",
    label: "Too Easy",
    caption: "Yawn… wake me up when it's hard 🥱",
    accent: "#64748b",
  },
  {
    id: "cooked",
    emoji: "🔥",
    label: "Cooked",
    caption: "You are beyond COOKED 🔥",
    accent: "#fb923c",
  },
];

export const TAUNT_EMOTE_MAP: Record<string, TauntEmote> = Object.fromEntries(
  TAUNT_EMOTES.map((e) => [e.id, e])
);

let sharedCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) sharedCtx = new Ctor();
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function tone(
  ctx: AudioContext,
  type: OscillatorType,
  freqStart: number,
  freqEnd: number,
  startOffset: number,
  duration: number,
  gainPeak = 0.22
) {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
  }
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + Math.min(0.02, duration * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playEmoteSound(emoteId: string): void {
  const ctx = getAudioCtx();
  if (!ctx) return;

  switch (emoteId) {
    case "heheheha":
      // Iconic bouncy staccato "HE-HE-HE-HAAA!"
      tone(ctx, "sawtooth", 330, 350, 0.0, 0.09, 0.16);
      tone(ctx, "sawtooth", 392, 415, 0.11, 0.09, 0.17);
      tone(ctx, "sawtooth", 440, 470, 0.22, 0.09, 0.18);
      tone(ctx, "sawtooth", 587, 523, 0.34, 0.24, 0.22);
      break;

    case "crying":
      // Classic sad descending wah-wah-waaaah
      tone(ctx, "triangle", 392, 370, 0.0, 0.22, 0.22);
      tone(ctx, "triangle", 370, 349, 0.24, 0.22, 0.22);
      tone(ctx, "triangle", 349, 293, 0.48, 0.45, 0.24);
      break;

    case "clown":
      // Double nasal clown horn honk-honk!
      tone(ctx, "sawtooth", 460, 420, 0.0, 0.14, 0.2);
      tone(ctx, "square", 690, 630, 0.0, 0.14, 0.1);
      tone(ctx, "sawtooth", 510, 440, 0.19, 0.22, 0.22);
      tone(ctx, "square", 765, 660, 0.19, 0.22, 0.1);
      break;

    case "soclose":
      // Mocking slide whistle up then crash down
      tone(ctx, "sine", 420, 1050, 0.0, 0.22, 0.22);
      tone(ctx, "sine", 1050, 240, 0.24, 0.32, 0.24);
      break;

    case "bigbrain":
      // Smug sparkly 200 IQ chime
      tone(ctx, "sine", 587, 587, 0.0, 0.12, 0.18);
      tone(ctx, "sine", 784, 784, 0.1, 0.12, 0.18);
      tone(ctx, "sine", 1175, 1175, 0.2, 0.35, 0.22);
      break;

    case "tooeasy":
      // Lazy descending sigh
      tone(ctx, "sine", 520, 210, 0.0, 0.5, 0.2);
      break;

    case "cooked":
      // Dramatic mini airhorn triple-blast
      tone(ctx, "sawtooth", 440, 445, 0.0, 0.11, 0.18);
      tone(ctx, "sawtooth", 554, 560, 0.0, 0.11, 0.14);
      tone(ctx, "sawtooth", 440, 445, 0.14, 0.11, 0.18);
      tone(ctx, "sawtooth", 554, 560, 0.14, 0.11, 0.14);
      tone(ctx, "sawtooth", 440, 430, 0.28, 0.32, 0.2);
      tone(ctx, "sawtooth", 554, 540, 0.28, 0.32, 0.15);
      break;

    case "gpsbroken":
    case "wrongplanet":
      // Sci-fi radar blip + downward crash
      tone(ctx, "sine", 880, 1200, 0.0, 0.12, 0.16);
      tone(ctx, "sawtooth", 640, 150, 0.14, 0.38, 0.2);
      break;

    case "blindfold":
    case "sideeye":
      // Suspicious dramatic low-high eyebrow raise
      tone(ctx, "triangle", 196, 185, 0.0, 0.18, 0.22);
      tone(ctx, "sawtooth", 147, 110, 0.2, 0.42, 0.22);
      break;

    case "holdthisl":
    case "choked":
    case "uninstall":
      // Harsh buzzer + sad drop
      tone(ctx, "sawtooth", 180, 165, 0.0, 0.22, 0.22);
      tone(ctx, "square", 150, 95, 0.24, 0.42, 0.18);
      break;

    case "npc":
    case "tutorial":
      // Robotic dial-up boop-beep-boop
      tone(ctx, "square", 520, 520, 0.0, 0.07, 0.13);
      tone(ctx, "square", 390, 390, 0.09, 0.07, 0.13);
      tone(ctx, "square", 260, 220, 0.18, 0.22, 0.15);
      break;

    case "rentfree":
    case "freeelo":
    case "carry":
      // Smug cash-register / coin ding-ding!
      tone(ctx, "sine", 987, 987, 0.0, 0.09, 0.18);
      tone(ctx, "sine", 1318, 1318, 0.1, 0.28, 0.2);
      break;

    case "goodjob":
    default:
      // Cheeky kiss pop + warm chime
      tone(ctx, "sine", 420, 960, 0.0, 0.08, 0.2);
      tone(ctx, "triangle", 784, 784, 0.12, 0.14, 0.18);
      tone(ctx, "triangle", 1046.5, 1046.5, 0.24, 0.26, 0.2);
      break;
  }
}

/**
 * Huge celebratory party fanfare synth for the 5x comeback glitch!
 */
export function playGlitchPartyFanfare(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  // Rising arcade arpeggio + brassy victory chord + sparkle chimes
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
  notes.forEach((freq, i) => {
    tone(ctx, "triangle", freq, freq, i * 0.065, 0.22, 0.22);
    tone(ctx, "sawtooth", freq * 0.5, freq * 0.5, i * 0.065, 0.2, 0.1);
  });
  // Big final chord burst
  tone(ctx, "sawtooth", 523.25, 523.25, 0.44, 0.65, 0.16);
  tone(ctx, "sawtooth", 659.25, 659.25, 0.44, 0.65, 0.15);
  tone(ctx, "sawtooth", 783.99, 783.99, 0.44, 0.65, 0.15);
  tone(ctx, "triangle", 1046.5, 1046.5, 0.44, 0.72, 0.22);
  // Sparkle twinkles
  tone(ctx, "sine", 2093, 2349, 0.56, 0.18, 0.14);
  tone(ctx, "sine", 2637, 2637, 0.68, 0.25, 0.14);
}

/**
 * Seismic rumble + comical sad wah-wah-wah-waaaah trumpet for Earthquake!
 */
export function playEarthquakeSadTrumpet(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  // Low seismic rumble
  tone(ctx, "sawtooth", 72, 48, 0.0, 0.9, 0.18);
  tone(ctx, "triangle", 55, 40, 0.05, 1.1, 0.2);
  // Classic sad trombone / trumpet: D4 -> C#4 -> C4 -> B3 (with vibrato-like slide)
  tone(ctx, "sawtooth", 293.66, 288, 0.22, 0.28, 0.2);
  tone(ctx, "sawtooth", 277.18, 272, 0.54, 0.28, 0.2);
  tone(ctx, "sawtooth", 261.63, 257, 0.86, 0.28, 0.2);
  tone(ctx, "sawtooth", 246.94, 218, 1.18, 0.78, 0.24);
}

/**
 * Clean celebratory chime when the final leaderboard bar count-up reveals the winner.
 */
export function playWinnerRevealChime(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  tone(ctx, "triangle", 523.25, 523.25, 0.0, 0.16, 0.16);
  tone(ctx, "triangle", 659.25, 659.25, 0.08, 0.18, 0.16);
  tone(ctx, "triangle", 783.99, 783.99, 0.16, 0.24, 0.18);
  tone(ctx, "sine", 1046.5, 1046.5, 0.24, 0.45, 0.2);
}

/**
 * Subtle dry comedic sting when a rare performance roast callout appears.
 */
export function playRoastSting(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  tone(ctx, "triangle", 220, 196, 0.0, 0.14, 0.14);
  tone(ctx, "triangle", 165, 130, 0.16, 0.34, 0.16);
}
