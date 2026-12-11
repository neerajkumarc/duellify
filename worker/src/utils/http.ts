import type { Env } from "../env";

export interface ProfileRow {
  id: string;
  name: string;
  avatar_color: string;
  wins: number;
  losses: number;
  streak_count: number;
  last_game_played_at: number | null;
  streak_days: string;
  created_at: number;
  last_active_at: number;
}

export interface ProfileDTO {
  id: string;
  name: string;
  avatarColor: string;
  wins: number;
  losses: number;
  streakCount: number;
  lastGamePlayedAt: number | null;
  streakDays: string;
  createdAt: number;
  lastActiveAt: number;
  // Present only on per-mode ranked leaderboard entries.
  rating?: number;
}

export function mapProfileRow(row: ProfileRow): ProfileDTO {
  return {
    id: row.id,
    name: row.name,
    avatarColor: row.avatar_color,
    wins: row.wins,
    losses: row.losses,
    streakCount: row.streak_count,
    lastGamePlayedAt: row.last_game_played_at ?? null,
    streakDays: row.streak_days,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
  };
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorResponse(
  message: string,
  status = 400,
  code?: string,
): Response {
  const body = code
    ? { ok: false, error: message, code }
    : { ok: false, error: message };
  return jsonResponse(body, status);
}

export async function parseJsonBody<T = Record<string, unknown>>(
  request: Request,
): Promise<T | null> {
  try {
    const parsed = (await request.json()) as unknown;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export function buildCorsHeaders(request: Request, env: Env): Headers {
  const headers = new Headers();
  const configured = (env.CORS_ORIGIN ?? "*").trim();
  const requestOrigin = request.headers.get("Origin");

  if (!configured || configured === "*") {
    headers.set("Access-Control-Allow-Origin", "*");
  } else {
    const allowed = configured
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);

    if (allowed.includes("*")) {
      headers.set("Access-Control-Allow-Origin", "*");
    } else {
      headers.set("Vary", "Origin");
      if (requestOrigin && allowed.includes(requestOrigin)) {
        headers.set("Access-Control-Allow-Origin", requestOrigin);
      }
    }
  }

  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  );
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

export function normalizeAndValidateName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "Name must be a string" };
  }
  const name = raw.trim();
  if (name.length < 2 || name.length > 24) {
    return {
      ok: false,
      error: "Name must be between 2 and 24 characters",
    };
  }
  if (!/^[a-zA-Z0-9 _.-]+$/.test(name)) {
    return {
      ok: false,
      error:
        "Name may only contain letters, numbers, spaces, underscores, periods, and hyphens",
    };
  }
  return { ok: true, name };
}

export const ALLOWED_AVATAR_COLORS = [
  "green",
  "purple",
  "orange",
  "yellow",
  "blue",
] as const;

export const PROFILE_COLUMNS =
  "id, name, avatar_color, wins, losses, streak_count, last_game_played_at, streak_days, created_at, last_active_at";

export function parseClampedInt(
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

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRoomCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function validateAvatarColor(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  if ((ALLOWED_AVATAR_COLORS as readonly string[]).includes(raw)) {
    return raw;
  }
  return null;
}
