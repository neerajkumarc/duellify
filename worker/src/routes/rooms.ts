import { requireAuth } from "../auth";
import type { Env } from "../env";
import { generateRoomCode, jsonResponse } from "../utils/http";

export async function handleRoomsRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (request.method !== "POST" || url.pathname !== "/api/rooms") {
    return null;
  }

  const auth = await requireAuth(request, env);
  if (auth instanceof Response) {
    return auth;
  }

  const roomId = generateRoomCode();
  return jsonResponse({ roomId }, 201);
}
