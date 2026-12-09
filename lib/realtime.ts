import {
  type DuelClientMessage,
  type DuelServerMessage,
  type GameType,
  type OnlinePlayerSummary,
  type PresenceClientMessage,
  type PresenceServerMessage,
  type PresenceStatus,
} from "../shared/protocol";
import { getStoredAuthToken, getWsBaseUrl } from "./api";

export type {
  DuelClientMessage,
  DuelPlayerSnapshot,
  DuelServerMessage,
  FinalPlayerScore,
  GameType,
  MatchEndReason,
  OnlinePlayerSummary,
  PresenceClientMessage,
  PresenceServerMessage,
  PresenceStatus,
  QuestionPayload,
  RematchState,
  RoomPhase,
} from "../shared/protocol";

export { MODE_DURATION_MS } from "../shared/protocol";

const MIN_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 15_000;

function computeBackoffDelay(attempt: number): number {
  const exp = Math.min(attempt, 5);
  return Math.min(MAX_RECONNECT_DELAY_MS, MIN_RECONNECT_DELAY_MS * 2 ** exp);
}

function getLocalTzOffsetMinutes(): number {
  // Positive east of UTC (e.g., UTC+5:30 -> +330), matching worker/src/utils/streaks.ts
  return -new Date().getTimezoneOffset();
}

function subscribeToSet<T>(set: Set<T>, listener: T): () => void {
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

export class PresenceClient {
  private ws: WebSocket | null = null;
  private tokenOverride: string | null = null;
  private manuallyClosed = false;
  private connecting = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private desiredStatus: PresenceStatus = "idle";
  private pendingQueue: PresenceClientMessage[] = [];
  private stopReconnect = false;

  private readonly messageListeners = new Set<(msg: PresenceServerMessage) => void>();
  private readonly rosterListeners = new Set<
    (
      players: OnlinePlayerSummary[],
      msg: Extract<PresenceServerMessage, { type: "presence_ready" | "online_roster" }>,
    ) => void
  >();
  private readonly challengeIncomingListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "challenge_incoming" }>) => void
  >();
  private readonly challengeSentListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "challenge_sent" }>) => void
  >();
  private readonly challengeAcceptedListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "challenge_accepted" }>) => void
  >();
  private readonly challengeDeclinedListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "challenge_declined" }>) => void
  >();
  private readonly challengeCancelledListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "challenge_cancelled" }>) => void
  >();
  private readonly quickMatchWaitingListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "quick_match_waiting" }>) => void
  >();
  private readonly quickMatchFoundListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "quick_match_found" }>) => void
  >();
  private readonly quickMatchCancelledListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "quick_match_cancelled" }>) => void
  >();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private readonly errorListeners = new Set<
    (msg: Extract<PresenceServerMessage, { type: "error" }>) => void
  >();

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  async connect(token?: string): Promise<void> {
    if (token !== undefined) {
      this.tokenOverride = token;
    }
    this.manuallyClosed = false;
    this.stopReconnect = false;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (this.connecting) {
      return;
    }

    this.clearReconnectTimer();
    await this.openSocket();
  }

  disconnect(): void {
    this.manuallyClosed = true;
    this.stopReconnect = true;
    this.connecting = false;
    this.pendingQueue = [];
    this.clearReconnectTimer();

    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        try {
          socket.close(1000, "Client disconnect");
        } catch {
          // Ignore close errors during teardown
        }
      }
    }
    this.emitConnectionChange(false);
  }

  setStatus(status: PresenceStatus): void {
    this.desiredStatus = status;
    this.send({ type: "status_update", status });
  }

  sendChallenge(toProfileId: string, gameType: GameType): void {
    this.send({ type: "challenge_send", toProfileId, gameType });
  }

  respondChallenge(params: {
    challengeId: string;
    fromProfileId: string;
    accept: boolean;
    gameType: GameType;
  }): void;
  respondChallenge(
    challengeId: string,
    fromProfileId: string,
    accept: boolean,
    gameType: GameType,
  ): void;
  respondChallenge(
    challengeIdOrParams:
      | string
      | {
          challengeId: string;
          fromProfileId: string;
          accept: boolean;
          gameType: GameType;
        },
    fromProfileId?: string,
    accept?: boolean,
    gameType?: GameType,
  ): void {
    if (typeof challengeIdOrParams === "object") {
      this.send({
        type: "challenge_respond",
        challengeId: challengeIdOrParams.challengeId,
        fromProfileId: challengeIdOrParams.fromProfileId,
        accept: challengeIdOrParams.accept,
        gameType: challengeIdOrParams.gameType,
      });
      return;
    }

    if (
      fromProfileId === undefined ||
      accept === undefined ||
      gameType === undefined
    ) {
      throw new Error("respondChallenge requires challengeId, fromProfileId, accept, gameType");
    }

    this.send({
      type: "challenge_respond",
      challengeId: challengeIdOrParams,
      fromProfileId,
      accept,
      gameType,
    });
  }

  cancelChallenge(params: { challengeId: string; toProfileId: string }): void;
  cancelChallenge(challengeId: string, toProfileId: string): void;
  cancelChallenge(
    challengeIdOrParams: string | { challengeId: string; toProfileId: string },
    toProfileId?: string,
  ): void {
    if (typeof challengeIdOrParams === "object") {
      this.send({
        type: "challenge_cancel",
        challengeId: challengeIdOrParams.challengeId,
        toProfileId: challengeIdOrParams.toProfileId,
      });
      return;
    }
    if (toProfileId === undefined) {
      throw new Error("cancelChallenge requires challengeId and toProfileId");
    }
    this.send({
      type: "challenge_cancel",
      challengeId: challengeIdOrParams,
      toProfileId,
    });
  }

  joinQuickMatch(gameType: "math" | "tug"): void {
    this.send({ type: "quick_match_join", gameType });
  }

  cancelQuickMatch(): void {
    this.send({ type: "quick_match_cancel" });
  }

  ping(): void {
    this.send({ type: "ping", clientTime: Date.now() });
  }

  onMessage(listener: (msg: PresenceServerMessage) => void): () => void {
    return subscribeToSet(this.messageListeners, listener);
  }

  onRoster(
    listener: (
      players: OnlinePlayerSummary[],
      msg: Extract<PresenceServerMessage, { type: "presence_ready" | "online_roster" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.rosterListeners, listener);
  }

  onChallengeIncoming(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "challenge_incoming" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.challengeIncomingListeners, listener);
  }

  onChallengeSent(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "challenge_sent" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.challengeSentListeners, listener);
  }

  onChallengeAccepted(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "challenge_accepted" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.challengeAcceptedListeners, listener);
  }

  onChallengeDeclined(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "challenge_declined" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.challengeDeclinedListeners, listener);
  }

  onChallengeCancelled(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "challenge_cancelled" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.challengeCancelledListeners, listener);
  }

  onQuickMatchWaiting(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "quick_match_waiting" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.quickMatchWaitingListeners, listener);
  }

  onQuickMatchFound(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "quick_match_found" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.quickMatchFoundListeners, listener);
  }

  onQuickMatchCancelled(
    listener: (
      msg: Extract<PresenceServerMessage, { type: "quick_match_cancelled" }>,
    ) => void,
  ): () => void {
    return subscribeToSet(this.quickMatchCancelledListeners, listener);
  }

  onConnectionChange(listener: (connected: boolean) => void): () => void {
    return subscribeToSet(this.connectionListeners, listener);
  }

  onError(
    listener: (msg: Extract<PresenceServerMessage, { type: "error" }>) => void,
  ): () => void {
    return subscribeToSet(this.errorListeners, listener);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyClosed || this.stopReconnect || this.reconnectTimer !== null) {
      return;
    }
    const delay = computeBackoffDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manuallyClosed && !this.stopReconnect) {
        void this.openSocket();
      }
    }, delay);
  }

  private send(msg: PresenceClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (!this.manuallyClosed) {
      this.pendingQueue.push(msg);
    }
  }

  private async openSocket(): Promise<void> {
    if (this.manuallyClosed || this.connecting) return;
    this.connecting = true;

    try {
      const token = this.tokenOverride ?? (await getStoredAuthToken());
      if (this.manuallyClosed) {
        this.connecting = false;
        return;
      }
      if (!token) {
        this.connecting = false;
        this.emitConnectionChange(false);
        this.emitError({
          type: "error",
          code: "UNAUTHORIZED",
          message: "Missing authentication token",
          serverTime: Date.now(),
        });
        return;
      }

      const url = `${getWsBaseUrl()}/ws/presence?token=${encodeURIComponent(token)}`;
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket || this.manuallyClosed) return;
        this.connecting = false;
        this.reconnectAttempt = 0;
        this.emitConnectionChange(true);

        if (this.desiredStatus !== "idle") {
          socket.send(
            JSON.stringify({
              type: "status_update",
              status: this.desiredStatus,
            } satisfies PresenceClientMessage),
          );
        }

        if (this.pendingQueue.length > 0) {
          const queued = this.pendingQueue;
          this.pendingQueue = [];
          for (const item of queued) {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify(item));
            }
          }
        }
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        let msg: PresenceServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as PresenceServerMessage;
        } catch {
          return;
        }
        this.handleMessage(msg);
      };

      socket.onerror = () => {
        // Close event handles reconnect scheduling cleanly
      };

      socket.onclose = (event) => {
        if (this.ws === socket) {
          this.ws = null;
        }
        this.connecting = false;
        this.emitConnectionChange(false);

        if (event.code === 1008) {
          this.stopReconnect = true;
          return;
        }
        this.scheduleReconnect();
      };
    } catch {
      this.connecting = false;
      this.emitConnectionChange(false);
      this.scheduleReconnect();
    }
  }

  private handleMessage(msg: PresenceServerMessage): void {
    for (const listener of this.messageListeners) {
      listener(msg);
    }

    switch (msg.type) {
      case "presence_ready":
      case "online_roster":
        for (const listener of this.rosterListeners) {
          listener(msg.players, msg);
        }
        break;
      case "challenge_incoming":
        for (const listener of this.challengeIncomingListeners) {
          listener(msg);
        }
        break;
      case "challenge_sent":
        for (const listener of this.challengeSentListeners) {
          listener(msg);
        }
        break;
      case "challenge_accepted":
        for (const listener of this.challengeAcceptedListeners) {
          listener(msg);
        }
        break;
      case "challenge_declined":
        for (const listener of this.challengeDeclinedListeners) {
          listener(msg);
        }
        break;
      case "challenge_cancelled":
        for (const listener of this.challengeCancelledListeners) {
          listener(msg);
        }
        break;
      case "quick_match_waiting":
        for (const listener of this.quickMatchWaitingListeners) {
          listener(msg);
        }
        break;
      case "quick_match_found":
        for (const listener of this.quickMatchFoundListeners) {
          listener(msg);
        }
        break;
      case "quick_match_cancelled":
        for (const listener of this.quickMatchCancelledListeners) {
          listener(msg);
        }
        break;
      case "error":
        this.emitError(msg);
        break;
      case "pong":
        break;
    }
  }

  private emitConnectionChange(connected: boolean): void {
    for (const listener of this.connectionListeners) {
      listener(connected);
    }
  }

  private emitError(
    msg: Extract<PresenceServerMessage, { type: "error" }>,
  ): void {
    for (const listener of this.errorListeners) {
      listener(msg);
    }
  }
}

let sharedPresenceClient: PresenceClient | null = null;

export function getSharedPresenceClient(): PresenceClient {
  if (!sharedPresenceClient) {
    sharedPresenceClient = new PresenceClient();
  }
  return sharedPresenceClient;
}

export class DuelRoomClient {
  readonly roomId: string;

  private ws: WebSocket | null = null;
  private tokenOverride: string | null = null;
  private manuallyClosed = false;
  private stopReconnect = false;
  private connecting = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private clockOffsetMs = 0;
  private pendingQueue: DuelClientMessage[] = [];
  private lastJoinOptions: {
    gameType?: GameType;
    quizTopic?: string;
    questionCount?: number;
    tzOffsetMinutes?: number;
  } | null = null;

  private readonly messageListeners = new Set<(msg: DuelServerMessage) => void>();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private readonly errorListeners = new Set<
    (msg: Extract<DuelServerMessage, { type: "error" }>) => void
  >();

  constructor(roomId: string) {
    this.roomId = roomId.trim().toUpperCase();
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  getClockOffsetMs(): number {
    return this.clockOffsetMs;
  }

  getServerNow(): number {
    return Date.now() + this.clockOffsetMs;
  }

  getRemainingSeconds(endsAt: number | null | undefined): number {
    if (typeof endsAt !== "number" || !Number.isFinite(endsAt)) {
      return 0;
    }
    return Math.max(0, Math.ceil((endsAt - this.getServerNow()) / 1000));
  }

  async connect(token?: string): Promise<void> {
    if (token !== undefined) {
      this.tokenOverride = token;
    }
    this.manuallyClosed = false;
    this.stopReconnect = false;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (this.connecting) {
      return;
    }

    this.clearReconnectTimer();
    await this.openSocket();
  }

  disconnect(): void {
    this.manuallyClosed = true;
    this.stopReconnect = true;
    this.connecting = false;
    this.pendingQueue = [];
    this.clearReconnectTimer();

    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        try {
          socket.close(1000, "Client disconnect");
        } catch {
          // Ignore close errors during teardown
        }
      }
    }
    this.emitConnectionChange(false);
  }

  join(options?: {
    gameType?: GameType;
    quizTopic?: string;
    questionCount?: number;
    tzOffsetMinutes?: number;
  }): void {
    const payload: Extract<DuelClientMessage, { type: "join" }> = {
      type: "join",
      ...options,
      tzOffsetMinutes: options?.tzOffsetMinutes ?? getLocalTzOffsetMinutes(),
    };
    this.lastJoinOptions = {
      gameType: payload.gameType,
      quizTopic: payload.quizTopic,
      questionCount: payload.questionCount,
      tzOffsetMinutes: payload.tzOffsetMinutes,
    };
    this.send(payload, true);
  }

  updateConfig(options: {
    gameType?: GameType;
    quizTopic?: string;
    questionCount?: number;
  }): void {
    this.send({ type: "config_update", ...options }, true);
  }

  startGame(options?: {
    gameType?: GameType;
    quizTopic?: string;
    questionCount?: number;
    tzOffsetMinutes?: number;
  }): void {
    this.send(
      {
        type: "start_game",
        ...options,
        tzOffsetMinutes: options?.tzOffsetMinutes ?? getLocalTzOffsetMinutes(),
      },
      true,
    );
  }

  submitAnswer(questionIndex: number, selectedOption: number | string): void {
    this.send(
      {
        type: "answer",
        questionIndex,
        selectedOption,
      },
      false,
    );
  }

  requestRematch(tzOffsetMinutes?: number): void {
    this.send(
      {
        type: "rematch_request",
        tzOffsetMinutes: tzOffsetMinutes ?? getLocalTzOffsetMinutes(),
      },
      true,
    );
  }

  declineRematch(): void {
    this.send({ type: "rematch_decline" }, true);
  }

  ping(): void {
    this.send({ type: "ping", clientTime: Date.now() }, false);
  }

  subscribe(listener: (msg: DuelServerMessage) => void): () => void {
    return subscribeToSet(this.messageListeners, listener);
  }

  onMessage(listener: (msg: DuelServerMessage) => void): () => void {
    return this.subscribe(listener);
  }

  onConnectionChange(listener: (connected: boolean) => void): () => void {
    return subscribeToSet(this.connectionListeners, listener);
  }

  onError(
    listener: (msg: Extract<DuelServerMessage, { type: "error" }>) => void,
  ): () => void {
    return subscribeToSet(this.errorListeners, listener);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyClosed || this.stopReconnect || this.reconnectTimer !== null) {
      return;
    }
    const delay = computeBackoffDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manuallyClosed && !this.stopReconnect) {
        void this.openSocket();
      }
    }, delay);
  }

  private send(msg: DuelClientMessage, queueIfConnecting: boolean): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (queueIfConnecting && !this.manuallyClosed) {
      this.pendingQueue.push(msg);
    }
  }

  private async openSocket(): Promise<void> {
    if (this.manuallyClosed || this.connecting) return;
    this.connecting = true;

    try {
      const token = this.tokenOverride ?? (await getStoredAuthToken());
      if (this.manuallyClosed) {
        this.connecting = false;
        return;
      }
      if (!token) {
        this.connecting = false;
        this.emitConnectionChange(false);
        this.emitError({
          type: "error",
          code: "UNAUTHORIZED",
          message: "Missing authentication token",
          serverTime: Date.now(),
        });
        return;
      }

      const url = `${getWsBaseUrl()}/ws/room/${encodeURIComponent(this.roomId)}?token=${encodeURIComponent(token)}`;
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket || this.manuallyClosed) return;
        const isReconnect = this.reconnectAttempt > 0;
        this.connecting = false;
        this.reconnectAttempt = 0;
        this.emitConnectionChange(true);

        if (isReconnect && this.lastJoinOptions) {
          const hasQueuedJoin = this.pendingQueue.some((m) => m.type === "join");
          if (!hasQueuedJoin) {
            socket.send(
              JSON.stringify({
                type: "join",
                ...this.lastJoinOptions,
              } satisfies DuelClientMessage),
            );
          }
        }

        if (this.pendingQueue.length > 0) {
          const queued = this.pendingQueue;
          this.pendingQueue = [];
          for (const item of queued) {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify(item));
            }
          }
        }
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        let msg: DuelServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as DuelServerMessage;
        } catch {
          return;
        }
        this.handleMessage(msg);
      };

      socket.onerror = () => {
        // Close event handles reconnect scheduling cleanly
      };

      socket.onclose = (event) => {
        if (this.ws === socket) {
          this.ws = null;
        }
        this.connecting = false;
        this.emitConnectionChange(false);

        if (event.code === 1008) {
          this.stopReconnect = true;
          return;
        }
        this.scheduleReconnect();
      };
    } catch {
      this.connecting = false;
      this.emitConnectionChange(false);
      this.scheduleReconnect();
    }
  }

  private handleMessage(msg: DuelServerMessage): void {
    if (
      msg.type === "room_state" ||
      msg.type === "game_starting" ||
      msg.type === "question" ||
      msg.type === "pong"
    ) {
      if (typeof msg.serverTime === "number" && Number.isFinite(msg.serverTime)) {
        this.clockOffsetMs = msg.serverTime - Date.now();
      }
    }

    if (msg.type === "error") {
      if (msg.code === "ROOM_FULL" || msg.code === "UNAUTHORIZED") {
        this.stopReconnect = true;
      }
      this.emitError(msg);
    }

    for (const listener of this.messageListeners) {
      listener(msg);
    }
  }

  private emitConnectionChange(connected: boolean): void {
    for (const listener of this.connectionListeners) {
      listener(connected);
    }
  }

  private emitError(
    msg: Extract<DuelServerMessage, { type: "error" }>,
  ): void {
    for (const listener of this.errorListeners) {
      listener(msg);
    }
  }
}
