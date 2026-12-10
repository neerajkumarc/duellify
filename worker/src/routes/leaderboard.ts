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

  const { results } = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE wins > 0 OR losses > 0 ORDER BY wins DESC, losses ASC LIMIT ?1 OFFSET ?2`,
  )
    .bind(limit + 1, offset)
    .all<ProfileRow>();

  const rows = results ?? [];
  const hasMore = rows.length > limit;
  const entries: ProfileDTO[] = rows.slice(0, limit).map(mapProfileRow);

  // Only public/cacheable REST route: let browsers (web target) serve repeat
  // views from cache instead of spending a Worker request + D1 scan each time.
  return jsonResponse({ entries, hasMore }, 200, {
    "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
  });
}
