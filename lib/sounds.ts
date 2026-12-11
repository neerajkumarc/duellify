import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

// Tiny generated WAVs (scripts/generate-sounds.mjs). Players are created
// lazily and kept alive so repeated SFX have no per-play setup cost.
export type SoundName =
  | "correct"
  | "wrong"
  | "tick"
  | "go"
  | "win"
  | "lose"
  | "emote"
  | "matched";

const SOURCES: Record<SoundName, number> = {
  correct: require("../assets/sounds/correct.wav"),
  wrong: require("../assets/sounds/wrong.wav"),
  tick: require("../assets/sounds/tick.wav"),
  go: require("../assets/sounds/go.wav"),
  win: require("../assets/sounds/win.wav"),
  lose: require("../assets/sounds/lose.wav"),
  emote: require("../assets/sounds/emote.wav"),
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

export function playSound(name: SoundName): void {
  if (muted) return;
  try {
    if (!audioModeSet) {
      audioModeSet = true;
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    }
    const player = players[name] ?? (players[name] = createAudioPlayer(SOURCES[name]));
    void player.seekTo(0);
    player.play();
  } catch {
    // Audio is best-effort (web autoplay policies, unsupported devices).
  }
}
