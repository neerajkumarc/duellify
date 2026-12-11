// Daily challenge: one seeded solo run per UTC day, identical for everyone.
// Shared so the client can render questions locally from the seed while the
// worker verifies submitted answers against the same derivation.
import { roomIdToSeed } from "./math";

export const DAILY_QUESTION_COUNT = 20;
export const DAILY_DURATION_MS = 90_000;

// Quiz is excluded (AI cost/non-determinism) and ttt needs two players.
export type DailyGameType = "math" | "flags";

export function utcDateString(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function isDailyDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  );
}

export function dailySeed(date: string): number {
  return roomIdToSeed(`daily-${date}`) || 1;
}

export function dailyGameType(date: string): DailyGameType {
  const dayNumber = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  return dayNumber % 2 === 0 ? "math" : "flags";
}

export interface DailyConfig {
  date: string;
  gameType: DailyGameType;
  seed: number;
  questionCount: number;
  durationMs: number;
}

export function dailyConfig(date = utcDateString()): DailyConfig {
  return {
    date,
    gameType: dailyGameType(date),
    seed: dailySeed(date),
    questionCount: DAILY_QUESTION_COUNT,
    durationMs: DAILY_DURATION_MS,
  };
}
