import { extractBearerToken, verifyToken } from "./auth";
import type { Env } from "./env";
import { handleDailyRoute } from "./routes/daily";
import { handleFriendsRoute } from "./routes/friends";
import { handleLeaderboardRoute } from "./routes/leaderboard";
import { handleProfilesRoute } from "./routes/profiles";
import { handleQuizRoute } from "./routes/quiz";
import { handleRoomsRoute } from "./routes/rooms";
import { buildCorsHeaders, errorResponse, jsonResponse } from "./utils/http";
import { logEvent } from "./utils/log";

export { DuelRoom } from "./durable-objects/DuelRoom";
export { MatchmakerDO } from "./durable-objects/MatchmakerDO";
export { PresenceHubDO } from "./durable-objects/PresenceHubDO";

function withCors(
  response: Response,
  request: Request,
  env: Env,
): Response {
  const headers = new Headers(response.headers);
  const corsHeaders = buildCorsHeaders(request, env);
  corsHeaders.forEach((value, key) => {
    headers.set(key, value);
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function routeApiRequest(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  if (request.method === "GET" && url.pathname === "/api/health") {
    try {
      await env.DB.prepare("SELECT 1").first();
      return jsonResponse({ ok: true, db: true }, 200);
    } catch {
      return jsonResponse({ ok: false, db: false }, 500);
    }
  }

  const handlers = [
    handleProfilesRoute,
    handleLeaderboardRoute,
    handleRoomsRoute,
    handleFriendsRoute,
    handleQuizRoute,
    handleDailyRoute,
  ];

  for (const handler of handlers) {
    const response = await handler(request, env, url);
    if (response) {
      return response;
    }
  }

  return errorResponse("Not found", 404);
}

interface VerifiedWsProfile {
  id: string;
  name: string;
  avatar_color: string;
}

async function authenticateWebSocket(
  request: Request,
  env: Env,
  url: URL,
): Promise<{ profile: VerifiedWsProfile } | { response: Response }> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return { response: errorResponse("Expected Upgrade: websocket", 426) };
  }

  if (!env.AUTH_SECRET) {
    return { response: errorResponse("Unauthorized", 401) };
  }

  const queryToken = url.searchParams.get("token")?.trim() || null;
  const token = queryToken || extractBearerToken(request);
  if (!token) {
    return { response: errorResponse("Unauthorized", 401) };
  }

  const payload = await verifyToken(token, env.AUTH_SECRET);
  if (!payload) {
    return { response: errorResponse("Unauthorized", 401) };
  }

  const profile = await env.DB.prepare(
    "SELECT id, name, avatar_color FROM profiles WHERE id = ?1",
  )
    .bind(payload.sub)
    .first<VerifiedWsProfile>();

  if (!profile) {
    return { response: errorResponse("Unauthorized", 401) };
  }

  return { profile };
}

function buildForwardedWsRequest(
  request: Request,
  profile: VerifiedWsProfile,
  roomId?: string,
): Request {
  const headers = new Headers(request.headers);
  for (const key of Array.from(headers.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("x-profile-") || lower === "x-room-id") {
      headers.delete(key);
    }
  }
  headers.set("X-Profile-Id", profile.id);
  headers.set("X-Profile-Name", profile.name);
  headers.set("X-Profile-Color", profile.avatar_color);
  if (roomId) {
    headers.set("X-Room-Id", roomId);
  }
  return new Request(request.url, {
    method: request.method,
    headers,
  });
}

async function routeWebSocketRequest(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  // Branch first (unknown path is 404), then method, then room-id decode:
  // preserves the original 404/405/400/401 precedence for both branches.
  let roomId: string | undefined;
  const roomMatch = url.pathname.match(/^\/ws\/room\/([^/]+)$/);
  if (!roomMatch && url.pathname !== "/ws/presence") {
    return errorResponse("Not found", 404);
  }
  if (request.method !== "GET") {
    return errorResponse("Method not allowed", 405);
  }
  if (roomMatch) {
    try {
      roomId = decodeURIComponent(roomMatch[1]).trim().toUpperCase();
    } catch {
      return errorResponse("Invalid room ID", 400);
    }
    if (!roomId) {
      return errorResponse("Invalid room ID", 400);
    }
  }
  const auth = await authenticateWebSocket(request, env, url);
  if ("response" in auth) {
    return auth.response;
  }

  const namespace = roomId ? env.DUEL_ROOM : env.PRESENCE_HUB;
  const stub = namespace.get(namespace.idFromName(roomId ?? "global"));
  return stub.fetch(buildForwardedWsRequest(request, auth.profile, roomId));
}

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
    const isWs = url.pathname === "/ws" || url.pathname.startsWith("/ws/");

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request, env),
      });
    }

    if (isApi) {
      try {
        const response = await routeApiRequest(request, env, url);
        return withCors(response, request, env);
      } catch (err) {
        logEvent("api_error", {
          path: url.pathname,
          message: err instanceof Error ? err.message : String(err),
        });
        return withCors(errorResponse("Internal server error", 500), request, env);
      }
    }

    if (isWs) {
      try {
        return await routeWebSocketRequest(request, env, url);
      } catch (err) {
        logEvent("ws_error", {
          path: url.pathname,
          message: err instanceof Error ? err.message : String(err),
        });
        return errorResponse("Internal server error", 500);
      }
    }

    if (!env.ASSETS) {
      return errorResponse("Not found", 404);
    }

    const assetResponse = await env.ASSETS.fetch(request);

    // The HTML shell and the service worker script must always be
    // revalidated: if either is served from a stale HTTP cache, clients keep
    // booting an old bundle (e.g. the greyed-out pre-launch Flag Guessing
    // card) long after a deploy. Hashed JS/CSS assets stay cacheable — only
    // the entry points are pinned to no-cache.
    const isServiceWorker = url.pathname === "/sw.js";
    const isHtml =
      assetResponse.headers.get("content-type")?.includes("text/html") ?? false;
    if (isServiceWorker || isHtml) {
      const headers = new Headers(assetResponse.headers);
      headers.set("Cache-Control", "no-cache");
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    return assetResponse;
  },
};
