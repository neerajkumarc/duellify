import { createToken, requireAuth } from "../auth";
import type { Env } from "../env";
import {
  PROFILE_COLUMNS,
  errorResponse,
  jsonResponse,
  mapProfileRow,
  normalizeAndValidateName,
  parseClampedInt,
  parseJsonBody,
  type ProfileDTO,
  type ProfileRow,
  validateAvatarColor,
} from "../utils/http";

const FORBIDDEN_PATCH_FIELDS = [
  "wins",
  "losses",
  "streakCount",
  "streak_count",
  "lastGamePlayedAt",
  "last_game_played_at",
  "streakDays",
  "streak_days",
  "id",
  "createdAt",
  "created_at",
] as const;

function isUniqueConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("UNIQUE constraint failed") ||
    message.includes("SQLITE_CONSTRAINT_UNIQUE") ||
    message.includes("SQLITE_CONSTRAINT")
  );
}

async function handleCreateProfile(
  request: Request,
  env: Env,
): Promise<Response> {
  const body = await parseJsonBody<Record<string, unknown>>(request);
  if (!body) {
    return errorResponse("Invalid JSON body", 400);
  }

  const nameResult = normalizeAndValidateName(body.name);
  if (!nameResult.ok) {
    return errorResponse(nameResult.error, 400);
  }

  let avatarColor = "green";
  if (Object.prototype.hasOwnProperty.call(body, "avatarColor") && body.avatarColor !== undefined) {
    const validated = validateAvatarColor(body.avatarColor);
    if (!validated) {
      return errorResponse("Invalid avatarColor", 400);
    }
    avatarColor = validated;
  }

  if (!env.AUTH_SECRET) {
    return errorResponse("Server auth is not configured", 500);
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const row: ProfileRow = {
    id,
    name: nameResult.name,
    avatar_color: avatarColor,
    wins: 0,
    losses: 0,
    streak_count: 0,
    last_game_played_at: null,
    streak_days: "",
    created_at: now,
    last_active_at: now,
  };

  try {
    await env.DB.prepare(
      `INSERT INTO profiles (${PROFILE_COLUMNS}) VALUES (?1, ?2, ?3, 0, 0, 0, NULL, '', ?4, ?5)`,
    )
      .bind(row.id, row.name, row.avatar_color, row.created_at, row.last_active_at)
      .run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return errorResponse("Username is already taken", 409);
    }
    throw err;
  }

  const token = await createToken(row.id, env.AUTH_SECRET);
  return jsonResponse({ profile: mapProfileRow(row), token }, 201);
}

async function handleGetMe(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) {
    return auth;
  }

  const row = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ?1`,
  )
    .bind(auth.profileId)
    .first<ProfileRow>();

  if (!row) {
    return errorResponse("Profile not found", 404);
  }

  return jsonResponse({ profile: mapProfileRow(row) }, 200);
}

async function handlePatchMe(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) {
    return auth;
  }

  const body = await parseJsonBody<Record<string, unknown>>(request);
  if (!body) {
    return errorResponse("Invalid JSON body", 400);
  }

  for (const field of FORBIDDEN_PATCH_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      return errorResponse(`Field '${field}' cannot be modified`, 400);
    }
  }

  let nextName: string | undefined;
  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    const nameResult = normalizeAndValidateName(body.name);
    if (!nameResult.ok) {
      return errorResponse(nameResult.error, 400);
    }
    nextName = nameResult.name;
  }

  let nextAvatarColor: string | undefined;
  if (Object.prototype.hasOwnProperty.call(body, "avatarColor")) {
    const validated = validateAvatarColor(body.avatarColor);
    if (!validated) {
      return errorResponse("Invalid avatarColor", 400);
    }
    nextAvatarColor = validated;
  }

  const existing = await env.DB.prepare("SELECT id FROM profiles WHERE id = ?1")
    .bind(auth.profileId)
    .first<{ id: string }>();

  if (!existing) {
    return errorResponse("Profile not found", 404);
  }

  const now = Date.now();
  const setClauses: string[] = ["last_active_at = ?1"];
  const params: unknown[] = [now];
  let paramIndex = 2;

  if (nextName !== undefined) {
    setClauses.push(`name = ?${paramIndex}`);
    params.push(nextName);
    paramIndex++;
  }

  if (nextAvatarColor !== undefined) {
    setClauses.push(`avatar_color = ?${paramIndex}`);
    params.push(nextAvatarColor);
    paramIndex++;
  }

  params.push(auth.profileId);

  try {
    await env.DB.prepare(
      `UPDATE profiles SET ${setClauses.join(", ")} WHERE id = ?${paramIndex}`,
    )
      .bind(...params)
      .run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return errorResponse("Username is already taken", 409);
    }
    throw err;
  }

  const updated = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ?1`,
  )
    .bind(auth.profileId)
    .first<ProfileRow>();

  if (!updated) {
    return errorResponse("Profile not found", 404);
  }

  return jsonResponse({ profile: mapProfileRow(updated) }, 200);
}

async function handleCheckName(env: Env, url: URL): Promise<Response> {
  const nameResult = normalizeAndValidateName(url.searchParams.get("name"));
  if (!nameResult.ok) {
    return errorResponse(nameResult.error, 400);
  }

  const excludeId = url.searchParams.get("excludeId")?.trim() || null;

  const existing = await env.DB.prepare(
    "SELECT id FROM profiles WHERE name = ?1",
  )
    .bind(nameResult.name)
    .first<{ id: string }>();

  const available =
    !existing || (excludeId !== null && existing.id === excludeId);

  return jsonResponse({ available }, 200);
}

async function handleSearchProfiles(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) {
    return auth;
  }

  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length < 2) {
    return errorResponse("Search query 'q' must be at least 2 characters", 400);
  }

  const limit = parseClampedInt(url.searchParams.get("limit"), 20, 1, 20);
  const escaped = q.replace(/[\\%_]/g, "\\$&");
  const pattern = `%${escaped}%`;

  const { results } = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE name LIKE ?1 ESCAPE '\\' AND id != ?2 ORDER BY name ASC LIMIT ?3`,
  )
    .bind(pattern, auth.profileId, limit)
    .all<ProfileRow>();

  const profiles: ProfileDTO[] = (results ?? []).map(mapProfileRow);
  return jsonResponse({ profiles }, 200);
}

interface PlayerRatingDTO {
  gameType: string;
  rating: number;
  wins: number;
  losses: number;
}

interface RecentMatchDTO {
  id: string;
  gameType: string;
  opponentId: string;
  opponentName: string | null;
  // Scores from the viewed player's perspective (myScore is theirs,
  // opponentScore is the opponent's), regardless of p1/p2 seat.
  myScore: number;
  opponentScore: number;
  winnerId: string | null;
  reason: string;
  finishedAt: number;
}

// Public profile lookup by id (any authenticated user). Used by the client
// to show FRESH wins/losses/streak in the profile modal — presence rosters
// and cached list data carry no (or stale) stats, which made the modal
// permanently show 0W/0L for players tapped from the online stories bar.
// Also returns per-mode ratings and recent matches (from this player's
// perspective) for the public profile view.
async function handleGetProfileById(
  request: Request,
  env: Env,
  profileId: string,
  url: URL,
): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) {
    return auth;
  }

  // Match history pages in fixed 10s: clients fetch more on demand instead
  // of every profile view paying for the full history (resource saving).
  const matchesOffset = parseClampedInt(
    url.searchParams.get("matchesOffset"),
    0,
    0,
    1000,
  );

  const row = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ?1`,
  )
    .bind(profileId)
    .first<ProfileRow>();

  if (!row) {
    return errorResponse("Profile not found", 404);
  }

  const [ratingsRes, matchesRes] = await Promise.all([
    // PK (profile_id, game_type) bounds this to the player's own rows.
    env.DB.prepare(
      `SELECT game_type AS gameType, rating, wins, losses
       FROM player_ratings WHERE profile_id = ?1
       ORDER BY rating DESC LIMIT 10`,
    )
      .bind(profileId)
      .all<PlayerRatingDTO>(),
    // Ordered via idx_matches_finished_at; LEFT JOIN keeps the match even
    // if the opponent profile was removed (opponentName then null).
    env.DB.prepare(
      `SELECT m.id AS id, m.game_type AS gameType,
              CASE WHEN m.player1_id = ? THEN m.player2_id ELSE m.player1_id END AS opponentId,
              opp.name AS opponentName,
              CASE WHEN m.player1_id = ? THEN m.p1_score ELSE m.p2_score END AS myScore,
              CASE WHEN m.player1_id = ? THEN m.p2_score ELSE m.p1_score END AS opponentScore,
              m.winner_id AS winnerId, m.reason AS reason, m.finished_at AS finishedAt
       FROM matches m
       LEFT JOIN profiles opp
         ON opp.id = CASE WHEN m.player1_id = ? THEN m.player2_id ELSE m.player1_id END
       WHERE m.player1_id = ? OR m.player2_id = ?
       ORDER BY m.finished_at DESC LIMIT 11 OFFSET ?`,
    )
      .bind(
        profileId,
        profileId,
        profileId,
        profileId,
        profileId,
        profileId,
        matchesOffset,
      )
      .all<RecentMatchDTO>(),
  ]);

  const ratings: PlayerRatingDTO[] = ratingsRes.results ?? [];
  const fetchedMatches: RecentMatchDTO[] = matchesRes.results ?? [];
  // One extra row tells the client whether another page exists, without a
  // second COUNT query.
  const hasMoreMatches = fetchedMatches.length > 10;
  const recentMatches = fetchedMatches.slice(0, 10);

  return jsonResponse(
    { profile: mapProfileRow(row), ratings, recentMatches, hasMoreMatches },
    200,
  );
}


export async function handleProfilesRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const { pathname } = url;

  if (pathname === "/api/profiles" && request.method === "POST") {
    return handleCreateProfile(request, env);
  }

  if (pathname === "/api/profiles/me") {
    if (request.method === "GET") {
      return handleGetMe(request, env);
    }
    if (request.method === "PATCH") {
      return handlePatchMe(request, env);
    }
    return null;
  }

  if (pathname === "/api/profiles/check-name" && request.method === "GET") {
    return handleCheckName(env, url);
  }

  if (pathname === "/api/profiles/search" && request.method === "GET") {
    return handleSearchProfiles(request, env, url);
  }

  // NOTE: /me, /check-name and /search above are matched first, so this
  // catch-all /:id pattern never shadows them.
  const byIdMatch = pathname.match(/^\/api\/profiles\/([^/]+)$/);
  if (byIdMatch && request.method === "GET") {
    return handleGetProfileById(request, env, decodeURIComponent(byIdMatch[1]), url);
  }

  return null;
}
