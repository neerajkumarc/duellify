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

// Public profile lookup by id (any authenticated user). Used by the client
// to show FRESH wins/losses/streak in the profile modal — presence rosters
// and cached list data carry no (or stale) stats, which made the modal
// permanently show 0W/0L for players tapped from the online stories bar.
async function handleGetProfileById(
  request: Request,
  env: Env,
  profileId: string,
): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) {
    return auth;
  }

  const row = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ?1`,
  )
    .bind(profileId)
    .first<ProfileRow>();

  if (!row) {
    return errorResponse("Profile not found", 404);
  }

  return jsonResponse({ profile: mapProfileRow(row) }, 200);
}

async function handleClaimLegacy(
  request: Request,
  env: Env,
): Promise<Response> {
  if (env.ALLOW_LEGACY_CLAIM !== "true") {
    return errorResponse("Legacy claim is disabled", 403);
  }

  const body = await parseJsonBody<Record<string, unknown>>(request);
  if (!body) {
    return errorResponse("Invalid JSON body", 400);
  }

  const profileId =
    typeof body.profileId === "string" ? body.profileId.trim() : "";
  if (!profileId) {
    return errorResponse("profileId is required", 400);
  }

  const row = await env.DB.prepare(
    `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ?1`,
  )
    .bind(profileId)
    .first<ProfileRow>();

  if (!row) {
    return errorResponse("Profile not found", 404);
  }

  if (!env.AUTH_SECRET) {
    return errorResponse("Server auth is not configured", 500);
  }

  const token = await createToken(row.id, env.AUTH_SECRET);
  return jsonResponse({ profile: mapProfileRow(row), token }, 200);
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

  if (pathname === "/api/auth/claim-legacy" && request.method === "POST") {
    return handleClaimLegacy(request, env);
  }

  // NOTE: /me, /check-name and /search above are matched first, so this
  // catch-all /:id pattern never shadows them.
  const byIdMatch = pathname.match(/^\/api\/profiles\/([^/]+)$/);
  if (byIdMatch && request.method === "GET") {
    return handleGetProfileById(request, env, decodeURIComponent(byIdMatch[1]));
  }

  return null;
}
