import { DurableObject } from "cloudflare:workers";
import type {
  GameType,
  OnlinePlayerSummary,
  PresenceClientMessage,
  PresenceServerMessage,
  PresenceStatus,
} from "../../../shared/protocol";
import type { Env } from "../env";
import { errorResponse, generateRoomCode } from "../utils/http";
import type { JoinQueueResult } from "./MatchmakerDO";
import { initializeDuelRoom } from "./DuelRoom";

interface PresenceAttachment {
  profileId: string;
  name: string;
  avatarColor: string;
  status: PresenceStatus;
  connectedAt: number;
  inQuickMatch?: boolean;
  replaced?: boolean;
}

type PendingChallengeRow = {
  challenge_id: string;
  from_profile_id: string;
  to_profile_id: string;
  game_type: string;
  created_at: number;
};

type RosterMetaRow = {
  dirty: number;
  last_broadcast_at: number;
};

const ROSTER_THROTTLE_MS = 5_000;
const MAX_ROSTER_PLAYERS = 30;
const CHALLENGE_TTL_MS = 120_000;

function isPresenceStatus(value: unknown): value is PresenceStatus {
  return value === "idle" || value === "in-lobby" || value === "in-game";
}

function isGameType(value: unknown): value is GameType {
  return value === "math" || value === "tug" || value === "quiz" || value === "flags" || value === "ttt" || value === "pong";
}

export class PresenceHubDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS roster_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          dirty INTEGER NOT NULL DEFAULT 0,
          last_broadcast_at INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO roster_meta (id, dirty, last_broadcast_at)
        VALUES (1, 0, 0);

        CREATE TABLE IF NOT EXISTS challenges (
          challenge_id TEXT PRIMARY KEY,
          from_profile_id TEXT NOT NULL,
          to_profile_id TEXT NOT NULL,
          game_type TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_challenges_from
          ON challenges(from_profile_id);
      `);
    });
  }

  private getAttachment(ws: WebSocket): PresenceAttachment | null {
    try {
      const data = ws.deserializeAttachment() as PresenceAttachment | null;
      if (!data || typeof data.profileId !== "string") {
        return null;
      }
      return data;
    } catch {
      return null;
    }
  }

  private getActiveSockets(excludeWs?: WebSocket): WebSocket[] {
    return this.filterActiveSockets(this.ctx.getWebSockets(), excludeWs);
  }

  private getActiveSocketsForProfile(
    profileId: string,
    excludeWs?: WebSocket,
  ): WebSocket[] {
    return this.filterActiveSockets(this.ctx.getWebSockets(profileId), excludeWs);
  }

  private filterActiveSockets(
    sockets: WebSocket[],
    excludeWs?: WebSocket,
  ): WebSocket[] {
    const active: WebSocket[] = [];
    for (const ws of sockets) {
      if (excludeWs && ws === excludeWs) {
        continue;
      }
      const attachment = this.getAttachment(ws);
      if (!attachment || attachment.replaced) {
        continue;
      }
      active.push(ws);
    }
    return active;
  }

  private buildRoster(): OnlinePlayerSummary[] {
    const byProfile = new Map<string, OnlinePlayerSummary>();
    for (const ws of this.getActiveSockets()) {
      const att = this.getAttachment(ws);
      if (!att) continue;
      byProfile.set(att.profileId, {
        profileId: att.profileId,
        name: att.name,
        avatarColor: att.avatarColor,
        status: att.status,
        connectedAt: att.connectedAt,
      });
    }

    return Array.from(byProfile.values())
      .sort((a, b) => a.connectedAt - b.connectedAt)
      .slice(0, MAX_ROSTER_PLAYERS);
  }

  private send(ws: WebSocket, message: PresenceServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Socket may already be closing or closed
    }
  }

  private sendToProfile(
    profileId: string,
    message: PresenceServerMessage,
  ): boolean {
    const sockets = this.getActiveSocketsForProfile(profileId);
    if (sockets.length === 0) {
      return false;
    }
    for (const ws of sockets) {
      this.send(ws, message);
    }
    return true;
  }

  private sendError(ws: WebSocket, code: string, message: string): void {
    this.send(ws, {
      type: "error",
      code,
      message,
      serverTime: Date.now(),
    });
  }

  private broadcastRoster(sockets: WebSocket[], now: number): void {
    const payload = JSON.stringify({
      type: "online_roster",
      players: this.buildRoster(),
      serverTime: now,
    } satisfies PresenceServerMessage);

    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch {
        // Ignore send errors on closing sockets
      }
    }
  }

  private async scheduleRosterBroadcast(options?: {
    skipIfSingleSocket?: boolean;
  }): Promise<void> {
    const sockets = this.getActiveSockets();
    if (sockets.length === 0) {
      this.ctx.storage.sql.exec(
        "UPDATE roster_meta SET dirty = 0 WHERE id = 1",
      );
      return;
    }

    if (options?.skipIfSingleSocket && sockets.length <= 1) {
      return;
    }

    const now = Date.now();
    const meta = this.ctx.storage.sql
      .exec<RosterMetaRow>(
        "SELECT dirty, last_broadcast_at FROM roster_meta WHERE id = 1",
      )
      .toArray()[0] ?? { dirty: 0, last_broadcast_at: 0 };

    if (now - meta.last_broadcast_at >= ROSTER_THROTTLE_MS) {
      this.broadcastRoster(sockets, now);
      this.ctx.storage.sql.exec(
        "UPDATE roster_meta SET dirty = 0, last_broadcast_at = ? WHERE id = 1",
        now,
      );
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE roster_meta SET dirty = 1 WHERE id = 1",
    );
    const existingAlarm = await this.ctx.storage.getAlarm();
    if (existingAlarm === null) {
      await this.ctx.storage.setAlarm(
        meta.last_broadcast_at + ROSTER_THROTTLE_MS,
      );
    }
  }

  private pruneChallenges(now: number): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM challenges WHERE created_at <= ?",
      now - CHALLENGE_TTL_MS,
    );
  }

  private async leaveMatchmaker(profileId: string): Promise<void> {
    try {
      const stub = this.env.MATCHMAKER.get(
        this.env.MATCHMAKER.idFromName("global"),
      );
      await stub.fetch("https://matchmaker/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId }),
      });
    } catch {
      // Best-effort cleanup
    }
  }

  async alarm(): Promise<void> {
    const meta = this.ctx.storage.sql
      .exec<RosterMetaRow>(
        "SELECT dirty, last_broadcast_at FROM roster_meta WHERE id = 1",
      )
      .toArray()[0];

    const sockets = this.getActiveSockets();
    if (meta && meta.dirty === 1 && sockets.length > 0) {
      const now = Date.now();
      this.broadcastRoster(sockets, now);
      this.ctx.storage.sql.exec(
        "UPDATE roster_meta SET dirty = 0, last_broadcast_at = ? WHERE id = 1",
        now,
      );
      return;
    }

    this.ctx.storage.sql.exec("UPDATE roster_meta SET dirty = 0 WHERE id = 1");
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return errorResponse("Expected WebSocket upgrade", 426);
    }

    const profileId = request.headers.get("X-Profile-Id")?.trim();
    const name = request.headers.get("X-Profile-Name")?.trim();
    const avatarColor =
      request.headers.get("X-Profile-Color")?.trim() || "green";

    if (!profileId || !name) {
      return errorResponse("Unauthorized", 401);
    }

    // Replace any previous active WebSocket(s) for the same profileId cleanly
    const existingSockets = this.ctx.getWebSockets(profileId);
    for (const prevWs of existingSockets) {
      const prevAttachment = this.getAttachment(prevWs);
      if (prevAttachment && !prevAttachment.replaced) {
        prevWs.serializeAttachment({
          ...prevAttachment,
          replaced: true,
        } satisfies PresenceAttachment);
      }
      try {
        prevWs.close(1000, "Replaced by new connection");
      } catch {
        // Ignore if already closed
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const now = Date.now();
    const attachment: PresenceAttachment = {
      profileId,
      name,
      avatarColor,
      status: "idle",
      connectedAt: now,
      inQuickMatch: false,
      replaced: false,
    };

    this.ctx.acceptWebSocket(server, [profileId]);
    server.serializeAttachment(attachment);

    this.send(server, {
      type: "presence_ready",
      profileId,
      players: this.buildRoster(),
      serverTime: now,
    });

    await this.scheduleRosterBroadcast({ skipIfSingleSocket: true });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    rawMessage: string | ArrayBuffer,
  ): Promise<void> {
    const sender = this.getAttachment(ws);
    if (!sender || sender.replaced) {
      return;
    }

    let text: string;
    if (typeof rawMessage === "string") {
      text = rawMessage;
    } else {
      text = new TextDecoder().decode(rawMessage);
    }

    let msg: PresenceClientMessage;
    try {
      msg = JSON.parse(text) as PresenceClientMessage;
    } catch {
      this.sendError(ws, "INVALID_JSON", "Malformed JSON message");
      return;
    }

    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
      this.sendError(ws, "INVALID_MESSAGE", "Invalid message payload");
      return;
    }

    const now = Date.now();

    switch (msg.type) {
      case "ping": {
        this.send(ws, {
          type: "pong",
          clientTime: msg.clientTime,
          serverTime: now,
        });
        return;
      }

      case "status_update": {
        if (!isPresenceStatus(msg.status)) {
          this.sendError(ws, "INVALID_STATUS", "Invalid presence status");
          return;
        }
        if (sender.status !== msg.status) {
          ws.serializeAttachment({
            ...sender,
            status: msg.status,
          } satisfies PresenceAttachment);
          await this.scheduleRosterBroadcast();
        }
        return;
      }

      case "challenge_send": {
        const toProfileId =
          typeof msg.toProfileId === "string" ? msg.toProfileId.trim() : "";
        if (!toProfileId || toProfileId === sender.profileId) {
          this.sendError(
            ws,
            "INVALID_CHALLENGE",
            "Valid target profileId is required",
          );
          return;
        }
        if (!isGameType(msg.gameType)) {
          this.sendError(ws, "INVALID_GAME_TYPE", "Invalid game type");
          return;
        }

        const targetSockets = this.getActiveSocketsForProfile(toProfileId);
        const targetAttachment =
          targetSockets.length > 0 ? this.getAttachment(targetSockets[0]) : null;
        if (!targetAttachment) {
          this.sendError(ws, "PLAYER_OFFLINE", "Player is not online");
          return;
        }

        this.pruneChallenges(now);
        const challengeId = crypto.randomUUID();

        this.ctx.storage.sql.exec(
          `INSERT INTO challenges (challenge_id, from_profile_id, to_profile_id, game_type, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          challengeId,
          sender.profileId,
          toProfileId,
          msg.gameType,
          now,
        );

        this.sendToProfile(toProfileId, {
          type: "challenge_incoming",
          challengeId,
          fromProfileId: sender.profileId,
          fromName: sender.name,
          fromAvatarColor: sender.avatarColor,
          gameType: msg.gameType,
          serverTime: now,
        });

        this.send(ws, {
          type: "challenge_sent",
          challengeId,
          toProfileId: targetAttachment.profileId,
          toName: targetAttachment.name,
          toAvatarColor: targetAttachment.avatarColor,
          gameType: msg.gameType,
          serverTime: now,
        });
        return;
      }

      case "challenge_respond": {
        const challengeId =
          typeof msg.challengeId === "string" ? msg.challengeId.trim() : "";
        const fromProfileId =
          typeof msg.fromProfileId === "string" ? msg.fromProfileId.trim() : "";

        if (!challengeId || !fromProfileId || typeof msg.accept !== "boolean") {
          this.sendError(
            ws,
            "INVALID_CHALLENGE",
            "Invalid challenge response",
          );
          return;
        }

        this.pruneChallenges(now);
        const pending = this.ctx.storage.sql
          .exec<PendingChallengeRow>(
            `SELECT challenge_id, from_profile_id, to_profile_id, game_type, created_at
             FROM challenges
             WHERE challenge_id = ?`,
            challengeId,
          )
          .toArray()[0];

        if (
          !pending ||
          pending.to_profile_id !== sender.profileId ||
          pending.from_profile_id !== fromProfileId
        ) {
          this.sendError(
            ws,
            "CHALLENGE_NOT_FOUND",
            "Challenge expired or no longer active",
          );
          return;
        }

        this.ctx.storage.sql.exec(
          "DELETE FROM challenges WHERE challenge_id = ?",
          challengeId,
        );

        if (!msg.accept) {
          this.sendToProfile(fromProfileId, {
            type: "challenge_declined",
            challengeId,
            byProfileId: sender.profileId,
            byName: sender.name,
            serverTime: now,
          });
          return;
        }

        const challengerSockets = this.getActiveSocketsForProfile(fromProfileId);
        const challengerAttachment =
          challengerSockets.length > 0
            ? this.getAttachment(challengerSockets[0])
            : null;
        if (!challengerAttachment) {
          this.sendError(
            ws,
            "PLAYER_OFFLINE",
            "Challenger is no longer online",
          );
          return;
        }

        const roomId = generateRoomCode();
        const gameType = (isGameType(pending.game_type)
          ? pending.game_type
          : "math") as GameType;

        // Fix host (challenger) and gameType in the room BEFORE either player
        // connects — otherwise whoever connected first became host with the
        // default "math" game, overriding the challenged game in the lobby.
        await initializeDuelRoom(this.env, {
          roomId,
          hostProfileId: fromProfileId,
          gameType,
        });

        this.sendToProfile(fromProfileId, {
          type: "challenge_accepted",
          challengeId,
          roomId,
          gameType,
          isHost: true,
          opponentId: sender.profileId,
          opponentName: sender.name,
          serverTime: now,
        });

        this.send(ws, {
          type: "challenge_accepted",
          challengeId,
          roomId,
          gameType,
          isHost: false,
          opponentId: challengerAttachment.profileId,
          opponentName: challengerAttachment.name,
          serverTime: now,
        });
        return;
      }

      case "challenge_cancel": {
        const challengeId =
          typeof msg.challengeId === "string" ? msg.challengeId.trim() : "";
        const toProfileId =
          typeof msg.toProfileId === "string" ? msg.toProfileId.trim() : "";
        if (!challengeId || !toProfileId) {
          this.sendError(ws, "INVALID_CHALLENGE", "Invalid challenge cancel");
          return;
        }

        const pending = this.ctx.storage.sql
          .exec<PendingChallengeRow>(
            `SELECT challenge_id, from_profile_id, to_profile_id, game_type, created_at
             FROM challenges
             WHERE challenge_id = ? AND from_profile_id = ?`,
            challengeId,
            sender.profileId,
          )
          .toArray()[0];

        if (pending) {
          this.ctx.storage.sql.exec(
            "DELETE FROM challenges WHERE challenge_id = ?",
            challengeId,
          );
          this.sendToProfile(pending.to_profile_id, {
            type: "challenge_cancelled",
            challengeId,
            byProfileId: sender.profileId,
            serverTime: now,
          });
        }
        return;
      }

      case "quick_match_join": {
        if (msg.gameType !== "math" && msg.gameType !== "tug") {
          this.sendError(
            ws,
            "INVALID_GAME_TYPE",
            "Quick match supports 'math' or 'tug'",
          );
          return;
        }

        const stub = this.env.MATCHMAKER.get(
          this.env.MATCHMAKER.idFromName("global"),
        );
        const res = await stub.fetch("https://matchmaker/join", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            profileId: sender.profileId,
            name: sender.name,
            avatarColor: sender.avatarColor,
            gameType: msg.gameType,
          }),
        });

        if (!res.ok) {
          this.sendError(ws, "MATCHMAKER_ERROR", "Failed to join quick match");
          return;
        }

        const result = (await res.json()) as JoinQueueResult;
        const matchTime = Date.now();

        if (!result.matched) {
          const latest = this.getAttachment(ws);
          if (latest && !latest.replaced) {
            ws.serializeAttachment({
              ...latest,
              inQuickMatch: true,
            } satisfies PresenceAttachment);
          }
          this.send(ws, {
            type: "quick_match_waiting",
            gameType: msg.gameType,
            serverTime: matchTime,
          });
          return;
        }

        const hostSockets = this.getActiveSocketsForProfile(result.hostId);
        if (hostSockets.length === 0) {
          // Host disconnected mid-matchmaking; re-queue current player once
          const retryRes = await stub.fetch("https://matchmaker/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              profileId: sender.profileId,
              name: sender.name,
              avatarColor: sender.avatarColor,
              gameType: msg.gameType,
            }),
          });
          if (!retryRes.ok) {
            this.sendError(ws, "MATCHMAKER_ERROR", "Failed to join quick match");
            return;
          }
          const retryResult = (await retryRes.json()) as JoinQueueResult;
          if (!retryResult.matched) {
            const latest = this.getAttachment(ws);
            if (latest && !latest.replaced) {
              ws.serializeAttachment({
                ...latest,
                inQuickMatch: true,
              } satisfies PresenceAttachment);
            }
            this.send(ws, {
              type: "quick_match_waiting",
              gameType: msg.gameType,
              serverTime: Date.now(),
            });
            return;
          }
          Object.assign(result, retryResult);
        }

        const resolvedHostSockets = this.getActiveSocketsForProfile(
          result.hostId,
        );
        const guestSockets = this.getActiveSocketsForProfile(result.guestId);
        const hostAtt =
          resolvedHostSockets.length > 0
            ? this.getAttachment(resolvedHostSockets[0])
            : null;
        const guestAtt =
          guestSockets.length > 0 ? this.getAttachment(guestSockets[0]) : null;

        for (const hws of resolvedHostSockets) {
          const att = this.getAttachment(hws);
          if (att) {
            hws.serializeAttachment({
              ...att,
              inQuickMatch: false,
            } satisfies PresenceAttachment);
          }
        }
        for (const gws of guestSockets) {
          const att = this.getAttachment(gws);
          if (att) {
            gws.serializeAttachment({
              ...att,
              inQuickMatch: false,
            } satisfies PresenceAttachment);
          }
        }

        // Same race as challenges: pin host/gameType before either connects.
        await initializeDuelRoom(this.env, {
          roomId: result.roomId,
          hostProfileId: result.hostId,
          gameType: result.gameType,
        });

        this.sendToProfile(result.hostId, {
          type: "quick_match_found",
          roomId: result.roomId,
          isHost: true,
          gameType: result.gameType,
          opponentId: result.guestId,
          opponentName: guestAtt?.name ?? result.guestName,
          serverTime: matchTime,
        });

        this.sendToProfile(result.guestId, {
          type: "quick_match_found",
          roomId: result.roomId,
          isHost: false,
          gameType: result.gameType,
          opponentId: result.hostId,
          opponentName: hostAtt?.name ?? result.hostName,
          serverTime: matchTime,
        });
        return;
      }

      case "quick_match_cancel": {
        await this.leaveMatchmaker(sender.profileId);
        const latest = this.getAttachment(ws);
        if (latest && !latest.replaced) {
          ws.serializeAttachment({
            ...latest,
            inQuickMatch: false,
          } satisfies PresenceAttachment);
        }
        this.send(ws, {
          type: "quick_match_cancelled",
          serverTime: Date.now(),
        });
        return;
      }

      default: {
        this.sendError(ws, "UNKNOWN_MESSAGE", "Unknown message type");
      }
    }
  }

  private async handleSocketDisconnect(ws: WebSocket): Promise<void> {
    const attachment = this.getAttachment(ws);
    if (!attachment || attachment.replaced) {
      return;
    }

    try {
      ws.serializeAttachment({
        ...attachment,
        replaced: true,
      } satisfies PresenceAttachment);
    } catch {
      // Socket may already be finalized
    }

    const remaining = this.getActiveSocketsForProfile(attachment.profileId, ws);
    if (remaining.length > 0) {
      return;
    }

    if (attachment.inQuickMatch) {
      await this.leaveMatchmaker(attachment.profileId);
    }

    const outgoing = this.ctx.storage.sql
      .exec<PendingChallengeRow>(
        `SELECT challenge_id, from_profile_id, to_profile_id, game_type, created_at
         FROM challenges
         WHERE from_profile_id = ?`,
        attachment.profileId,
      )
      .toArray();

    if (outgoing.length > 0) {
      const now = Date.now();
      this.ctx.storage.sql.exec(
        "DELETE FROM challenges WHERE from_profile_id = ?",
        attachment.profileId,
      );
      for (const ch of outgoing) {
        this.sendToProfile(ch.to_profile_id, {
          type: "challenge_cancelled",
          challengeId: ch.challenge_id,
          byProfileId: attachment.profileId,
          serverTime: now,
        });
      }
    }

    await this.scheduleRosterBroadcast();
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    await this.handleSocketDisconnect(ws);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // Ignore close error
    }
    await this.handleSocketDisconnect(ws);
  }
}
