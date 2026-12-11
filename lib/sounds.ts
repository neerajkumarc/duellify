import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

// Tiny generated WAVs (scripts/generate-sounds.mjs). Players are created once
// and kept alive; preloadSounds() creates them at app start because creating
// a player only *starts* async loading (new Audio() fetch on web, AVPlayerItem
// prepare on iOS) — creating lazily in playSound made the first play of each
// distinct SFX wait on that load.
export type SoundName =
  | "correct"
  | "wrong"
  | "tick"
  | "go"
  | "win"
  | "lose"
  | "matched";

const SOURCES: Record<SoundName, number> = {
  correct: require("../assets/sounds/correct.wav"),
  wrong: require("../assets/sounds/wrong.wav"),
  tick: require("../assets/sounds/tick.wav"),
  go: require("../assets/sounds/go.wav"),
  win: require("../assets/sounds/win.wav"),
  lose: require("../assets/sounds/lose.wav"),
  matched: require("../assets/sounds/matched.wav"),
};

const MUTE_KEY = "sound_muted";

let muted = false;
let prefLoaded = false;
let audioModeSet = false;
const players: Partial<Record<SoundName, AudioPlayer>> = {};

export async function loadSoundPreference(): Promise<void> {
  if (prefLoaded) return;
  prefLoaded = true;
  try {
    muted = (await AsyncStorage.getItem(MUTE_KEY)) === "1";
  } catch {
    // Default to sound on if storage is unavailable.
  }
}

export function isSoundMuted(): boolean {
  return muted;
}

export function setSoundMuted(value: boolean): void {
  muted = value;
  AsyncStorage.setItem(MUTE_KEY, value ? "1" : "0").catch(() => {
    // Preference is best-effort.
  });
}

function ensurePlayer(name: SoundName): AudioPlayer {
  if (!audioModeSet) {
    audioModeSet = true;
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  }
  return players[name] ?? (players[name] = createAudioPlayer(SOURCES[name]));
}

// Create every player up front so the files are fetched/decoded/buffered long
// before the first triggering event (call from the root layout on mount).
export function preloadSounds(): void {
  try {
    (Object.keys(SOURCES) as SoundName[]).forEach(ensurePlayer);
  } catch {
    // Audio is best-effort; playSound still creates players lazily as a fallback.
  }
}

export function playSound(name: SoundName): void {
  if (muted) return;
  try {
    const player = ensurePlayer(name);
    if (player.currentTime > 0) {
      // Finished or mid-play clip: rewind first, then play. The seek is async
      // on native, so chain play off it instead of racing it; a fresh player
      // (currentTime 0) skips the seek and plays immediately.
      void player
        .seekTo(0)
        .then(() => player.play())
        .catch(() => {});
    } else {
      player.play();
    }
  } catch {
    // Audio is best-effort (web autoplay policies, unsupported devices).
  }
}
