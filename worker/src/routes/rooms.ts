import { requireAuth } from "../auth";
import { initializeDuelRoom } from "../durable-objects/DuelRoom";
import type { GameType } from "../../../shared/protocol";
import type { Env } from "../env";
import { generateRoomCode, jsonResponse, parseJsonBody } from "../utils/http";

function isGameType(value: unknown): value is GameType {
  return value === "math" || value === "tug" || value === "quiz" || value === "flags" || value === "ttt" || value === "sudoku" || value === "unblock";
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

  const body = await parseJsonBody<{
    gameType?: unknown;
    quizTopic?: unknown;
    questionCount?: unknown;
  }>(request);

  const roomId = generateRoomCode();

  // Pre-create the room with the creator as host and the selected game, so a
  // guest connecting first (fast tap on the share link) cannot flip the host
  // or reset the game to the "math" default.
  await initializeDuelRoom(env, {
    roomId,
    hostProfileId: auth.profileId,
    gameType: isGameType(body?.gameType) ? body.gameType : undefined,
    quizTopic: typeof body?.quizTopic === "string" ? body.quizTopic : undefined,
    questionCount:
      typeof body?.questionCount === "number" ? body.questionCount : undefined,
  });

  return jsonResponse({ roomId }, 201);
}
