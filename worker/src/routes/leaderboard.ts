import { isGameType } from "../../../shared/protocol";
import type { Env } from "../env";
import {
  PROFILE_COLUMNS,
  jsonResponse,
  mapProfileRow,
  parseClampedInt,
  type ProfileDTO,
  type ProfileRow,
} from "../utils/http";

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
  const gameTypeParam = url.searchParams.get("gameType");
  const gameType = isGameType(gameTypeParam) ? gameTypeParam : null;

  let entries: ProfileDTO[];
  let hasMore: boolean;

  if (gameType) {
    // Per-mode ranked board: index-backed by (game_type, rating DESC).
    const { results } = await env.DB.prepare(
      `SELECT p.id AS id, p.name AS name, p.avatar_color AS avatar_color,
              p.wins AS wins, p.losses AS losses, p.streak_count AS streak_count,
              p.last_game_played_at AS last_game_played_at, p.streak_days AS streak_days,
              p.created_at AS created_at, p.last_active_at AS last_active_at,
              r.rating AS rating
       FROM player_ratings r
       JOIN profiles p ON p.id = r.profile_id
       WHERE r.game_type = ?1
       ORDER BY r.rating DESC, r.wins DESC
       LIMIT ?2 OFFSET ?3`,
    )
      .bind(gameType, limit + 1, offset)
      .all<ProfileRow & { rating: number }>();

    const rows = results ?? [];
    hasMore = rows.length > limit;
    entries = rows
      .slice(0, limit)
      .map((row) => ({ ...mapProfileRow(row), rating: row.rating }));
  } else {
    const { results } = await env.DB.prepare(
      `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE wins > 0 OR losses > 0 ORDER BY wins DESC, losses ASC LIMIT ?1 OFFSET ?2`,
    )
      .bind(limit + 1, offset)
      .all<ProfileRow>();

    const rows = results ?? [];
    hasMore = rows.length > limit;
    entries = rows.slice(0, limit).map(mapProfileRow);
  }

  // Only public/cacheable REST route: let browsers (web target) serve repeat
  // views from cache instead of spending a Worker request + D1 scan each time.
  return jsonResponse({ entries, hasMore }, 200, {
    "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
  });
}
