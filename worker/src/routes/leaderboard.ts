import type { Env } from "../env";
import {
  jsonResponse,
  mapProfileRow,
  type ProfileDTO,
  type ProfileRow,
} from "../utils/http";

const PROFILE_COLUMNS =
  "id, name, avatar_color, wins, losses, streak_count, last_game_played_at, streak_days, created_at, last_active_at";

function parseClampedInt(
  raw: string | null,
  defaultValue: number,
  min: number,
  max: number,
): number {
  if (raw === null || raw.trim() === "") {
    return defaultValue;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return defaultValue;
  }
  return Math.min(max, Math.max(min, parsed));
}

export async function handleLeaderboardRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (request.method !== "GET" || url.pathname !== "/api/leaderboard") {
    return null;
  }

  const limit = parseClampedInt(url.searchParams.get("limit"), 20, 1, 50);
  const offset = parseClampedInt(
    url.searchParams.get("offset"),
    0,
    0,
    Number.MAX_SAFE_INTEGER,
  );

  const { results } = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE wins > 0 OR losses > 0 ORDER BY wins DESC, losses ASC LIMIT ?1 OFFSET ?2`,
  )
    .bind(limit + 1, offset)
    .all<ProfileRow>();

  const rows = results ?? [];
  const hasMore = rows.length > limit;
  const entries: ProfileDTO[] = rows.slice(0, limit).map(mapProfileRow);

  return jsonResponse({ entries, hasMore }, 200);
}
