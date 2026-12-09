import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import { errorResponse, jsonResponse, parseJsonBody } from "../utils/http";

export type QuickMatchGameType = "math" | "tug";

export interface JoinQueueInput {
  profileId: string;
  name: string;
  avatarColor: string;
  gameType: QuickMatchGameType;
}

export interface LeaveQueueInput {
  profileId: string;
}

export type JoinQueueResult =
  | {
      matched: true;
      roomId: string;
      hostId: string;
      guestId: string;
      hostName: string;
      guestName: string;
      gameType: QuickMatchGameType;
    }
  | {
      matched: false;
    };

export interface LeaveQueueResult {
  ok: true;
  removed: boolean;
}

const QUEUE_TTL_MS = 25_000;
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

function isQuickMatchGameType(value: unknown): value is QuickMatchGameType {
  return value === "math" || value === "tug";
}

export class MatchmakerDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS queue (
          profile_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          avatar_color TEXT NOT NULL,
          game_type TEXT NOT NULL,
          enqueued_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_queue_mode_time
          ON queue(game_type, enqueued_at);
      `);
    });
  }

  private pruneExpired(now: number): void {
    const cutoff = now - QUEUE_TTL_MS;
    this.ctx.storage.sql.exec(
      "DELETE FROM queue WHERE enqueued_at <= ?",
      cutoff,
    );
  }

  async joinQueue(input: JoinQueueInput): Promise<JoinQueueResult> {
    const now = Date.now();
    this.pruneExpired(now);

    const waiter = this.ctx.storage.sql
      .exec<{
        profile_id: string;
        name: string;
        avatar_color: string;
        enqueued_at: number;
      }>(
        `SELECT profile_id, name, avatar_color, enqueued_at
         FROM queue
         WHERE game_type = ? AND profile_id != ?
         ORDER BY enqueued_at ASC
         LIMIT 1`,
        input.gameType,
        input.profileId,
      )
      .toArray()[0];

    if (waiter) {
      this.ctx.storage.sql.exec(
        "DELETE FROM queue WHERE profile_id IN (?, ?)",
        waiter.profile_id,
        input.profileId,
      );

      return {
        matched: true,
        roomId: generateRoomCode(),
        hostId: waiter.profile_id,
        guestId: input.profileId,
        hostName: waiter.name,
        guestName: input.name,
        gameType: input.gameType,
      };
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO queue (profile_id, name, avatar_color, game_type, enqueued_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         name = excluded.name,
         avatar_color = excluded.avatar_color,
         game_type = excluded.game_type,
         enqueued_at = excluded.enqueued_at`,
      input.profileId,
      input.name,
      input.avatarColor,
      input.gameType,
      now,
    );

    return { matched: false };
  }

  async leaveQueue(input: LeaveQueueInput): Promise<LeaveQueueResult> {
    const now = Date.now();
    this.pruneExpired(now);

    const existing = this.ctx.storage.sql
      .exec<{ profile_id: string }>(
        "SELECT profile_id FROM queue WHERE profile_id = ?",
        input.profileId,
      )
      .toArray();

    if (existing.length > 0) {
      this.ctx.storage.sql.exec(
        "DELETE FROM queue WHERE profile_id = ?",
        input.profileId,
      );
      return { ok: true, removed: true };
    }

    return { ok: true, removed: false };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/join") {
      const body = await parseJsonBody<Record<string, unknown>>(request);
      if (!body) {
        return errorResponse("Invalid JSON body", 400);
      }

      const profileId =
        typeof body.profileId === "string" ? body.profileId.trim() : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const avatarColor =
        typeof body.avatarColor === "string" && body.avatarColor.trim()
          ? body.avatarColor.trim()
          : "green";
      const gameType = body.gameType;

      if (!profileId || !name || !isQuickMatchGameType(gameType)) {
        return errorResponse(
          "profileId, name, and valid gameType ('math' | 'tug') are required",
          400,
        );
      }

      const result = await this.joinQueue({
        profileId,
        name,
        avatarColor,
        gameType,
      });
      return jsonResponse(result, 200);
    }

    if (request.method === "POST" && url.pathname === "/leave") {
      const body = await parseJsonBody<Record<string, unknown>>(request);
      if (!body) {
        return errorResponse("Invalid JSON body", 400);
      }

      const profileId =
        typeof body.profileId === "string" ? body.profileId.trim() : "";
      if (!profileId) {
        return errorResponse("profileId is required", 400);
      }

      const result = await this.leaveQueue({ profileId });
      return jsonResponse(result, 200);
    }

    return errorResponse("Not found", 404);
  }
}
