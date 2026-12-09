import { requireAuth } from "../auth";
import type { Env } from "../env";
import { jsonResponse } from "../utils/http";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 8;

function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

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
