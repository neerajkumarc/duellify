export interface ComputeUpdatedPlayerStatsInput {
  won: boolean;
  tied: boolean;
  currentWins: number;
  currentLosses: number;
  currentStreakCount: number;
  currentStreakDays: string;
  nowMs: number;
  tzOffsetMinutes?: number;
}

export interface UpdatedPlayerStats {
  wins: number;
  losses: number;
  streakCount: number;
  lastGamePlayedAt: number;
  streakDays: string;
  streakUpdated: boolean;
}

const MIN_TZ_OFFSET_MINUTES = -720;
const MAX_TZ_OFFSET_MINUTES = 840;
const MAX_STREAK_DAYS = 100;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

function formatUtcDate(ms: number): string {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function clampTzOffsetMinutes(tzOffsetMinutes?: number): number {
  if (
    typeof tzOffsetMinutes !== "number" ||
    !Number.isFinite(tzOffsetMinutes)
  ) {
    return 0;
  }
  return Math.max(
    MIN_TZ_OFFSET_MINUTES,
    Math.min(MAX_TZ_OFFSET_MINUTES, Math.trunc(tzOffsetMinutes)),
  );
}

export function computeUpdatedPlayerStats(
  input: ComputeUpdatedPlayerStatsInput,
): UpdatedPlayerStats {
  const {
    won,
    tied,
    currentWins,
    currentLosses,
    currentStreakCount,
    currentStreakDays,
    nowMs,
    tzOffsetMinutes,
  } = input;

  let wins = currentWins;
  let losses = currentLosses;
  if (!tied) {
    if (won) {
      wins += 1;
    } else {
      losses += 1;
    }
  }

  const clampedOffset = clampTzOffsetMinutes(tzOffsetMinutes);
  const localNowMs = nowMs + clampedOffset * MS_PER_MINUTE;
  const todayStr = formatUtcDate(localNowMs);
  const yesterdayStr = formatUtcDate(localNowMs - MS_PER_DAY);

  const existingDays = (currentStreakDays || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (existingDays.includes(todayStr)) {
    return {
      wins,
      losses,
      streakCount: currentStreakCount,
      lastGamePlayedAt: nowMs,
      streakDays: existingDays.slice(0, MAX_STREAK_DAYS).join(","),
      streakUpdated: false,
    };
  }

  const streakCount = existingDays.includes(yesterdayStr)
    ? Math.max(0, currentStreakCount) + 1
    : 1;

  const updatedDays = [todayStr, ...existingDays]
    .filter((value, index, arr) => arr.indexOf(value) === index)
    .slice(0, MAX_STREAK_DAYS);

  return {
    wins,
    losses,
    streakCount,
    lastGamePlayedAt: nowMs,
    streakDays: updatedDays.join(","),
    streakUpdated: true,
  };
}
