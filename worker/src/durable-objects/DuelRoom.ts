import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import { generateQuestion, roomIdToSeed } from "../../../shared/math";
import {
  SUDOKU_CELLS,
  SUDOKU_PUZZLES_PER_MATCH,
  SUDOKU_SIZE,
  applySudokuMove,
  generateSudokuPuzzle,
} from "../../../shared/sudoku";
import {
  FLAG_QUESTION_COUNT,
  MODE_DURATION_MS,
  isEmote,
  isGameType,
  type DuelClientMessage,
  type DuelPlayerSnapshot,
  type DuelServerMessage,
  type FinalPlayerScore,
  type GameType,
  type MatchEndReason,
  type QuestionPayload,
  type RematchState,
  type SudokuState,
  type TttSnapshot,
  type RoomPhase,
} from "../../../shared/protocol";
import { generateFlagQuestions } from "../../../shared/flags";
import { computeAnswerOutcome, matchesOption } from "../../../shared/scoring";
import {
  applyMove as applyTttMove,
  createBoard as createTttBoard,
  getRoundWinner as getTttRoundWinner,
  type TttBoard,
} from "../../../shared/tictactoe";
import { generateQuizQuestions } from "../routes/quiz";
import {
  clampTzOffsetMinutes,
  computeUpdatedPlayerStats,
} from "../utils/streaks";
import { errorResponse, jsonResponse, parseJsonBody } from "../utils/http";
import { computeElo } from "../utils/elo";
import { logEvent } from "../utils/log";

const COUNTDOWN_MS = 3_000;
const ANSWER_GRACE_MS = 250;
const ABANDON_TIMEOUT_MS = 20_000;
const FINISHED_CLEANUP_MS = 5 * 60_000;
const LOBBY_IDLE_TIMEOUT_MS = 15 * 60_000;
const TUG_WIN_THRESHOLD = 5;
const MIN_QUIZ_QUESTIONS = 15;
const MAX_QUIZ_QUESTIONS = 30;
const MIN_TTT_ROUNDS = 1;
const MAX_TTT_ROUNDS = 9;
const DEFAULT_TTT_ROUNDS = 3;
const DEFAULT_QUIZ_TOPIC = "General Knowledge";
const REMATCH_SEED_PRIME = 7919;
const SEED_MODULUS = 2147483647;
const EMOTE_RATE_LIMIT_MS = 2_000;

type AlarmKind = "start" | "abandon" | "timeout" | "cleanup";

type RoomMetaRow = {
  id: number;
  room_id: string;
  host_profile_id: string;
  game_type: string;
  phase: string;
  quiz_topic: string;
  question_count: number;
  seed: number;
  rematch_count: number;
  started_at: number | null;
  ends_at: number | null;
  created_at: number;
  last_activity_at: number;
  stats_persisted: number;
  is_generating: number;
  winner_id: string | null;
  tied: number;
  end_reason: string | null;
  final_scores_json: string | null;
  next_alarm_at: number | null;
  next_alarm_kind: string | null;
  ranked: number;
};

type PlayerRow = {
  profile_id: string;
  name: string;
  avatar_color: string;
  is_host: number;
  connected: number;
  disconnected_at: number | null;
  score: number;
  streak: number;
  pull_count: number;
  questions_answered: number;
  question_index: number;
  last_answer_at: number;
  tz_offset_minutes: number;
  rematch_state: string;
  last_emote_at: number;
};

type QuizQuestionRow = {
  idx: number;
  expression: string;
  options_json: string;
  correct_answer: string;
};

type TttStateRow = {
  id: number;
  board_json: string;
  turn_profile_id: string | null;
  round_number: number;
  starter_profile_id: string;
  host_wins: number;
  guest_wins: number;
  round_winner_id: string | null;
  round_draw: number;
};

type SudokuProgressRow = {
  profile_id: string;
  puzzle_index: number;
  board_json: string;
};

type D1ProfileStatsRow = {
  id: string;
  wins: number;
  losses: number;
  streak_count: number;
  streak_days: string;
};

interface SocketAttachment {
  profileId: string;
  name: string;
  avatarColor: string;
}

function clampTttRounds(value: unknown, fallback: number): number {
  const safeFallback =
    Number.isFinite(fallback) && fallback >= MIN_TTT_ROUNDS && fallback <= MAX_TTT_ROUNDS
      ? Math.trunc(fallback)
      : DEFAULT_TTT_ROUNDS;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return safeFallback;
  }
  return Math.min(MAX_TTT_ROUNDS, Math.max(MIN_TTT_ROUNDS, Math.trunc(value)));
}

// Modes whose questions are pre-generated and stored in the `questions`
// table (quiz via external generation, flags via local generation),
// rather than derived deterministically from the seed on the fly (math/tug).
function isStoredQuestionMode(gameType: string): boolean {
  return gameType === "quiz" || gameType === "flags";
}

function clampQuestionCount(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(
    MAX_QUIZ_QUESTIONS,
    Math.max(MIN_QUIZ_QUESTIONS, Math.trunc(value)),
  );
}

function normalizeQuizTopic(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim().slice(0, 60);
  return trimmed.length > 0 ? trimmed : DEFAULT_QUIZ_TOPIC;
}

// Callers that must reject an invalid gameType (config_update/start_game)
// validate it before calling this, so falling back here is unreachable for them.
function resolveConfig(
  meta: RoomMetaRow,
  msg: { gameType?: unknown; quizTopic?: unknown; questionCount?: unknown },
): { nextGameType: GameType; nextTopic: string; nextCount: number } {
  const nextGameType: GameType = isGameType(msg.gameType)
    ? msg.gameType
    : (meta.game_type as GameType);
  let nextCount: number;
  if (nextGameType === "ttt") {
    // question_count carries the rounds total for ttt (1..9), never the
    // quiz/flags 15..30 clamp. Default to 3 when switching into ttt.
    if (msg.questionCount !== undefined) {
      nextCount = clampTttRounds(
        msg.questionCount,
        meta.game_type === "ttt" ? meta.question_count : DEFAULT_TTT_ROUNDS,
      );
    } else if (meta.game_type === "ttt") {
      nextCount = clampTttRounds(meta.question_count, DEFAULT_TTT_ROUNDS);
    } else {
      nextCount = DEFAULT_TTT_ROUNDS;
    }
  } else if (nextGameType === "flags") {
    // Fixed 100-question seeded pool (see FLAG_QUESTION_COUNT): the lobby's
    // old 15–30 selector could be exhausted by the faster player. The pool
    // size is not configurable; the timer ends the match.
    nextCount = FLAG_QUESTION_COUNT;
  } else if (nextGameType === "sudoku") {
    // Exactly 3 puzzles per match; question_count carries the puzzle total.
    nextCount = SUDOKU_PUZZLES_PER_MATCH;
  } else if (msg.questionCount !== undefined) {
    nextCount = clampQuestionCount(msg.questionCount, meta.question_count);
  } else if (meta.game_type === "ttt" || meta.game_type === "sudoku") {
    // Switching away from a fixed-count mode: meta.question_count holds
    // rounds/puzzles, not quiz questions.
    nextCount = MIN_QUIZ_QUESTIONS;
  } else {
    nextCount = meta.question_count;
  }
  return {
    nextGameType,
    nextTopic:
      msg.quizTopic !== undefined
        ? normalizeQuizTopic(msg.quizTopic, meta.quiz_topic)
        : meta.quiz_topic,
    nextCount,
  };
}

function extractRoomId(request: Request): string {
  const headerRoomId = request.headers.get("X-Room-Id")?.trim();
  if (headerRoomId) {
    return headerRoomId.toUpperCase();
  }
  const pathname = new URL(request.url).pathname;
  const match = pathname.match(/\/ws\/room\/([^/]+)/i);
  if (match && match[1]) {
    return decodeURIComponent(match[1]).toUpperCase();
  }
  const parts = pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1];
  return last ? decodeURIComponent(last).toUpperCase() : "ROOM";
}

// Pre-create a duel room server-side so host/gameType are fixed before any
// player socket connects (see initializeRoom). Best-effort: on failure the
// first-connect fallback in fetch() still creates the room, so callers must
// not fail the user flow on an init error.
export async function initializeDuelRoom(
  env: Pick<Env, "DUEL_ROOM">,
  input: {
    roomId: string;
    hostProfileId: string;
    gameType?: GameType;
    quizTopic?: string;
    questionCount?: number;
    ranked?: boolean;
  },
): Promise<void> {
  try {
    const stub = env.DUEL_ROOM.get(env.DUEL_ROOM.idFromName(input.roomId));
    const res = await stub.fetch("https://duel-room/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      console.error(`initializeDuelRoom(${input.roomId}): init failed with ${res.status}`);
    }
  } catch (err) {
    console.error(`initializeDuelRoom(${input.roomId}): init threw`, err);
  }
}

export class DuelRoom extends DurableObject<Env> {
  private schemaReady = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ensureSchema();
    });
  }

  private ensureSchema(): void {
    if (this.schemaReady) {
      return;
    }
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        room_id TEXT NOT NULL,
        host_profile_id TEXT NOT NULL,
        game_type TEXT NOT NULL,
        phase TEXT NOT NULL,
        quiz_topic TEXT NOT NULL,
        question_count INTEGER NOT NULL,
        seed INTEGER NOT NULL,
        rematch_count INTEGER NOT NULL,
        started_at INTEGER,
        ends_at INTEGER,
        created_at INTEGER NOT NULL,
        last_activity_at INTEGER NOT NULL,
        stats_persisted INTEGER NOT NULL DEFAULT 0,
        is_generating INTEGER NOT NULL DEFAULT 0,
        winner_id TEXT,
        tied INTEGER NOT NULL DEFAULT 0,
        end_reason TEXT,
        final_scores_json TEXT,
        next_alarm_at INTEGER,
        next_alarm_kind TEXT,
        ranked INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS players (
        profile_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        is_host INTEGER NOT NULL,
        connected INTEGER NOT NULL,
        disconnected_at INTEGER,
        score INTEGER NOT NULL,
        streak INTEGER NOT NULL,
        pull_count INTEGER NOT NULL,
        questions_answered INTEGER NOT NULL,
        question_index INTEGER NOT NULL,
        last_answer_at INTEGER NOT NULL,
        tz_offset_minutes INTEGER NOT NULL DEFAULT 0,
        rematch_state TEXT NOT NULL DEFAULT 'none',
        last_emote_at INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS questions (
        idx INTEGER PRIMARY KEY,
        expression TEXT NOT NULL,
        options_json TEXT NOT NULL,
        correct_answer TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ttt_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        board_json TEXT NOT NULL,
        turn_profile_id TEXT,
        round_number INTEGER NOT NULL,
        starter_profile_id TEXT NOT NULL,
        host_wins INTEGER NOT NULL DEFAULT 0,
        guest_wins INTEGER NOT NULL DEFAULT 0,
        round_winner_id TEXT,
        round_draw INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sudoku_progress (
        profile_id TEXT PRIMARY KEY,
        puzzle_index INTEGER NOT NULL,
        board_json TEXT NOT NULL
      );

    `);
    // Existing rooms predate these columns: CREATE TABLE IF NOT EXISTS does
    // not add them, so migrate guarded.
    this.ensureColumn("players", "last_emote_at", "last_emote_at INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("room_meta", "ranked", "ranked INTEGER NOT NULL DEFAULT 0");
    this.schemaReady = true;
  }

  private ensureColumn(table: string, column: string, ddl: string): void {
    const columns = this.ctx.storage.sql
      .exec<{ name: string }>(`PRAGMA table_info(${table})`)
      .toArray();
    if (!columns.some((c) => c.name === column)) {
      this.ctx.storage.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  }

  private getRoomMeta(): RoomMetaRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoomMetaRow>("SELECT * FROM room_meta WHERE id = 1")
      .toArray();
    return rows[0] ?? null;
  }

  private getPlayers(): PlayerRow[] {
    return this.ctx.storage.sql
      .exec<PlayerRow>(
        "SELECT * FROM players ORDER BY is_host DESC, profile_id ASC",
      )
      .toArray();
  }

  private getPlayer(profileId: string): PlayerRow | null {
    const rows = this.ctx.storage.sql
      .exec<PlayerRow>(
        "SELECT * FROM players WHERE profile_id = ?1",
        profileId,
      )
      .toArray();
    return rows[0] ?? null;
  }

  private updateTzOffset(profileId: string, value: unknown): void {
    if (typeof value === "number" && Number.isFinite(value)) {
      this.ctx.storage.sql.exec(
        "UPDATE players SET tz_offset_minutes = ?1 WHERE profile_id = ?2",
        clampTzOffsetMinutes(value),
        profileId,
      );
    }
  }

  private broadcastRematchState(players: PlayerRow[], now: number): void {
    this.broadcast({
      type: "rematch_state",
      players: players.map((p) => ({
        profileId: p.profile_id,
        rematchState: p.rematch_state as RematchState,
      })),
      serverTime: now,
    });
  }

  private toPlayerSnapshot(p: PlayerRow): DuelPlayerSnapshot {
    return {
      profileId: p.profile_id,
      name: p.name,
      avatarColor: p.avatar_color,
      isHost: p.is_host === 1,
      connected: p.connected === 1,
      score: p.score,
      streak: p.streak,
      pullCount: p.pull_count,
      questionsAnswered: p.questions_answered,
      questionIndex: p.question_index,
      rematchState: p.rematch_state as RematchState,
    };
  }

  private computeNetRopePosition(players: PlayerRow[]): number {
    const host = players.find((p) => p.is_host === 1);
    const guest = players.find((p) => p.is_host === 0);
    return (host?.pull_count ?? 0) - (guest?.pull_count ?? 0);
  }

  // Persist pre-generated questions into the `questions` table, replacing
  // any questions from a previous match. Returns the number stored.
  private persistQuestions(
    questions: Array<{ expression: string; options: string[]; answer: string }>,
  ): number {
    this.ctx.storage.sql.exec("DELETE FROM questions");
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      this.ctx.storage.sql.exec(
        `INSERT INTO questions (idx, expression, options_json, correct_answer)
         VALUES (?1, ?2, ?3, ?4)`,
        i,
        q.expression,
        JSON.stringify(q.options),
        q.answer,
      );
    }
    return questions.length;
  }

  private parseTttBoard(boardJson: string): TttBoard {
    try {
      const parsed = JSON.parse(boardJson) as unknown;
      if (Array.isArray(parsed)) {
        const board = createTttBoard();
        for (let i = 0; i < 9; i++) {
          const v = parsed[i];
          board[i] = v === "X" || v === "O" ? v : null;
        }
        return board;
      }
    } catch {
      // fall through to empty board
    }
    return createTttBoard();
  }

  private getTttStateRow(): TttStateRow | null {
    const rows = this.ctx.storage.sql
      .exec<TttStateRow>("SELECT * FROM ttt_state WHERE id = 1")
      .toArray();
    return rows[0] ?? null;
  }

  private saveTttStateRow(row: {
    board: TttBoard;
    turnProfileId: string | null;
    roundNumber: number;
    starterProfileId: string;
    hostWins: number;
    guestWins: number;
    roundWinnerId: string | null;
    roundDraw: boolean;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO ttt_state (
         id, board_json, turn_profile_id, round_number, starter_profile_id,
         host_wins, guest_wins, round_winner_id, round_draw
       ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      JSON.stringify(row.board),
      row.turnProfileId,
      row.roundNumber,
      row.starterProfileId,
      row.hostWins,
      row.guestWins,
      row.roundWinnerId,
      row.roundDraw ? 1 : 0,
    );
  }

  private resetTttState(): void {
    const meta = this.getRoomMeta();
    const players = this.getPlayers();
    const hostId =
      players.find((p) => p.is_host === 1)?.profile_id ?? meta?.host_profile_id ?? "";
    this.saveTttStateRow({
      board: createTttBoard(),
      turnProfileId: hostId || null,
      roundNumber: 1,
      starterProfileId: hostId,
      hostWins: 0,
      guestWins: 0,
      roundWinnerId: null,
      roundDraw: false,
    });
  }

  private isTttMatchDecided(
    hostWins: number,
    guestWins: number,
    roundsTotal: number,
    roundNumber: number,
    roundWinnerId: string | null,
    roundDraw: boolean,
  ): boolean {
    if (hostWins > roundsTotal / 2 || guestWins > roundsTotal / 2) {
      return true;
    }
    return (
      roundNumber >= roundsTotal &&
      (roundWinnerId !== null || roundDraw)
    );
  }

  private buildTttSnapshot(meta: RoomMetaRow): TttSnapshot | null {
    if (meta.game_type !== "ttt") {
      return null;
    }
    const roundsTotal = clampTttRounds(meta.question_count, DEFAULT_TTT_ROUNDS);
    const row = this.getTttStateRow();
    if (!row) {
      const players = this.getPlayers();
      const host = players.find((p) => p.is_host === 1);
      const guest = players.find((p) => p.is_host === 0);
      const starterProfileId = host?.profile_id ?? meta.host_profile_id ?? "";
      return {
        board: createTttBoard(),
        turnProfileId: starterProfileId || null,
        round: 1,
        roundsTotal,
        hostWins: host?.score ?? 0,
        guestWins: guest?.score ?? 0,
        roundWinnerId: null,
        roundDraw: false,
        matchDecided: false,
        starterProfileId,
      };
    }
    const roundDraw = row.round_draw === 1;
    return {
      board: this.parseTttBoard(row.board_json),
      turnProfileId: row.turn_profile_id,
      round: row.round_number,
      roundsTotal,
      hostWins: row.host_wins,
      guestWins: row.guest_wins,
      roundWinnerId: row.round_winner_id,
      roundDraw,
      matchDecided: this.isTttMatchDecided(
        row.host_wins,
        row.guest_wins,
        roundsTotal,
        row.round_number,
        row.round_winner_id,
        roundDraw,
      ),
      starterProfileId: row.starter_profile_id,
    };
  }

  private broadcastTttState(now: number): void {
    const meta = this.getRoomMeta();
    if (!meta || meta.game_type !== "ttt") {
      return;
    }
    const ttt = this.buildTttSnapshot(meta);
    if (!ttt) return;
    this.broadcast({ type: "ttt_state", ttt, serverTime: now });
  }

  private emptySudokuBoard(): Array<number | null> {
    return new Array<number | null>(SUDOKU_CELLS).fill(null);
  }

  private parseSudokuBoard(boardJson: string): Array<number | null> {
    try {
      const parsed = JSON.parse(boardJson) as unknown;
      if (Array.isArray(parsed)) {
        const board = this.emptySudokuBoard();
        for (let i = 0; i < SUDOKU_CELLS; i++) {
          const value = parsed[i];
          board[i] =
            typeof value === "number" &&
            Number.isInteger(value) &&
            value >= 1 &&
            value <= 4
              ? value
              : null;
        }
        return board;
      }
    } catch {
      // fall through to empty board
    }
    return this.emptySudokuBoard();
  }

  private getSudokuProgress(profileId: string): SudokuProgressRow | null {
    const rows = this.ctx.storage.sql
      .exec<SudokuProgressRow>(
        "SELECT * FROM sudoku_progress WHERE profile_id = ?1",
        profileId,
      )
      .toArray();
    return rows[0] ?? null;
  }

  private resetSudokuProgress(): void {
    this.ctx.storage.sql.exec("DELETE FROM sudoku_progress");
    const empty = JSON.stringify(this.emptySudokuBoard());
    for (const p of this.getPlayers()) {
      this.ctx.storage.sql.exec(
        `INSERT INTO sudoku_progress (profile_id, puzzle_index, board_json)
         VALUES (?1, 0, ?2)`,
        p.profile_id,
        empty,
      );
    }
  }

  private buildSudokuState(
    meta: RoomMetaRow,
    player: PlayerRow,
  ): SudokuState | null {
    const progress = this.getSudokuProgress(player.profile_id);
    if (!progress) return null;
    const puzzleIndex = Math.min(
      SUDOKU_PUZZLES_PER_MATCH - 1,
      Math.max(0, Math.trunc(progress.puzzle_index)),
    );
    const puzzle = generateSudokuPuzzle(puzzleIndex, meta.seed);
    return {
      puzzleIndex,
      givens: puzzle.givens,
      board: this.parseSudokuBoard(progress.board_json),
      puzzlesTotal: SUDOKU_PUZZLES_PER_MATCH,
      completed: player.questions_answered >= SUDOKU_PUZZLES_PER_MATCH,
    };
  }

  private sendSudokuState(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    now: number,
  ): void {
    const state = this.buildSudokuState(meta, player);
    if (!state) return;
    this.send(ws, { type: "sudoku_state", ...state, serverTime: now });
  }

  private broadcastScoreUpdate(now: number): void {
    const players = this.getPlayers();
    this.broadcast({
      type: "score_update",
      players: players.map((p) => ({
        profileId: p.profile_id,
        score: p.score,
        streak: p.streak,
        pullCount: p.pull_count,
        questionsAnswered: p.questions_answered,
      })),
      netRopePosition: this.computeNetRopePosition(players),
      serverTime: now,
    });
  }

  private buildQuestionPayload(
    meta: RoomMetaRow,
    index: number,
    includeNext = true,
  ): QuestionPayload | null {
    if (meta.game_type === "ttt" || meta.game_type === "sudoku") {
      return null;
    }
    if (isStoredQuestionMode(meta.game_type) && index >= meta.question_count) {
      return null;
    }
    // Lookahead rides along so the client can advance locally the instant
    // it answers, with no server round-trip. Only quiz chains the full
    // remaining list (the client cannot derive AI questions). Math/tug are
    // endless (deterministic from meta.seed) and flags come from a fixed
    // seeded pool, so embed one level and the client derives the rest from
    // seed + its own index locally.
    const nextQuestion = includeNext
      ? this.buildQuestionPayload(meta, index + 1, meta.game_type === "quiz")
      : null;
    if (isStoredQuestionMode(meta.game_type)) {
      if (index >= meta.question_count) {
        return null;
      }
      const rows = this.ctx.storage.sql
        .exec<QuizQuestionRow>(
          "SELECT idx, expression, options_json, correct_answer FROM questions WHERE idx = ?1",
          index,
        )
        .toArray();
      const row = rows[0];
      if (!row) {
        return null;
      }
      const options = JSON.parse(row.options_json) as string[];
      return {
        index: row.idx,
        expression: row.expression,
        options,
        correctAnswer: row.correct_answer,
        nextQuestion,
      };
    }

    const q = generateQuestion(index, meta.seed);
    return {
      index,
      expression: q.expression,
      options: q.options,
      correctAnswer: q.answer,
      nextQuestion,
    };
  }

  private buildRoomStateMessage(
    meta: RoomMetaRow,
    players: PlayerRow[],
    forPlayer: PlayerRow,
    now: number,
  ): DuelServerMessage {
    let currentQuestion: QuestionPayload | null = null;
    if (meta.phase === "playing") {
      if (
        !isStoredQuestionMode(meta.game_type) ||
        forPlayer.questions_answered < meta.question_count
      ) {
        currentQuestion = this.buildQuestionPayload(
          meta,
          forPlayer.question_index,
        );
      }
    }

    let finalScores: Record<string, FinalPlayerScore> | undefined;
    if (meta.final_scores_json) {
      try {
        finalScores = JSON.parse(meta.final_scores_json) as Record<
          string,
          FinalPlayerScore
        >;
      } catch {
        finalScores = undefined;
      }
    }

    return {
      type: "room_state",
      roomId: meta.room_id,
      phase: meta.phase as RoomPhase,
      gameType: meta.game_type as GameType,
      seed: meta.seed,
      quizTopic: meta.quiz_topic,
      questionCount: meta.question_count,
      rematchCount: meta.rematch_count,
      isGenerating: meta.is_generating === 1,
      startedAt: meta.started_at,
      endsAt: meta.ends_at,
      serverTime: now,
      players: players.map((p) => this.toPlayerSnapshot(p)),
      netRopePosition: this.computeNetRopePosition(players),
      currentQuestion,
      ...(meta.game_type === "ttt" ? { ttt: this.buildTttSnapshot(meta) } : {}),
      ...(meta.phase === "finished"
        ? {
            winnerId: meta.winner_id,
            tied: meta.tied === 1,
            reason: (meta.end_reason as MatchEndReason | null) ?? null,
            finalScores,
          }
        : {}),
    };
  }

  private send(ws: WebSocket, msg: DuelServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore already closed sockets
    }
  }

  private sendError(
    ws: WebSocket,
    code: string,
    message: string,
    now = Date.now(),
  ): void {
    this.send(ws, {
      type: "error",
      code,
      message,
      serverTime: now,
    });
  }

  private broadcast(msg: DuelServerMessage, excludeWs?: WebSocket): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (excludeWs && ws === excludeWs) {
        continue;
      }
      try {
        ws.send(payload);
      } catch {
        // Ignore already closed sockets
      }
    }
  }

  private async scheduleNextAlarm(): Promise<void> {
    const meta = this.getRoomMeta();
    if (!meta) {
      return;
    }

    const candidates: Array<{ at: number; kind: AlarmKind }> = [];

    if (meta.phase === "lobby") {
      candidates.push({
        at: meta.last_activity_at + LOBBY_IDLE_TIMEOUT_MS,
        kind: "cleanup",
      });
    } else if (meta.phase === "countdown") {
      if (meta.started_at !== null) {
        candidates.push({ at: meta.started_at, kind: "start" });
      }
      for (const p of this.getPlayers()) {
        if (p.connected === 0 && p.disconnected_at !== null) {
          candidates.push({
            at: p.disconnected_at + ABANDON_TIMEOUT_MS,
            kind: "abandon",
          });
        }
      }
    } else if (meta.phase === "playing") {
      if (meta.ends_at !== null) {
        candidates.push({ at: meta.ends_at, kind: "timeout" });
      }
      for (const p of this.getPlayers()) {
        if (p.connected === 0 && p.disconnected_at !== null) {
          candidates.push({
            at: p.disconnected_at + ABANDON_TIMEOUT_MS,
            kind: "abandon",
          });
        }
      }
    } else if (meta.phase === "finished") {
      candidates.push({
        at: meta.last_activity_at + FINISHED_CLEANUP_MS,
        kind: "cleanup",
      });
    }

    if (candidates.length === 0) {
      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET next_alarm_at = NULL, next_alarm_kind = NULL WHERE id = 1",
      );
      await this.ctx.storage.deleteAlarm();
      return;
    }

    candidates.sort((a, b) => a.at - b.at);
    const next = candidates[0];

    this.ctx.storage.sql.exec(
      "UPDATE room_meta SET next_alarm_at = ?1, next_alarm_kind = ?2 WHERE id = 1",
      next.at,
      next.kind,
    );
    await this.ctx.storage.setAlarm(next.at);
  }

  private createRoomMeta(
    roomId: string,
    hostProfileId: string,
    gameType: GameType,
    quizTopic: string,
    questionCount: number,
    now: number,
    ranked = false,
  ): RoomMetaRow {
    const seed = roomIdToSeed(roomId) || 1;
    this.ctx.storage.sql.exec(
      `INSERT INTO room_meta (
        id, room_id, host_profile_id, game_type, phase, quiz_topic,
        question_count, seed, rematch_count, started_at, ends_at,
        created_at, last_activity_at, stats_persisted, is_generating, ranked
      ) VALUES (1, ?1, ?2, ?3, 'lobby', ?4, ?5, ?6, 0, NULL, NULL, ?7, ?7, 0, 0, ?8)`,
      roomId,
      hostProfileId,
      gameType,
      quizTopic,
      questionCount,
      seed,
      now,
      ranked ? 1 : 0,
    );
    return this.getRoomMeta()!;
  }

  // Server-side-only room pre-creation (POST /init via stub.fetch, never
  // routed from the public worker entrypoint). Challenge/quick-match/room
  // creation flows call this BEFORE telling either player to connect, so the
  // room's host and gameType are fixed up front. Previously the first player
  // to open a socket became host with gameType "math" (no query param), so if
  // the challenged player connected first, host flipped to them and the
  // challenged game (e.g. flags) was silently replaced by MathDuel while the
  // lobby URL still said ?gameType=flags. Idempotent: first init wins.
  async initializeRoom(input: {
    roomId: string;
    hostProfileId: string;
    gameType?: GameType;
    quizTopic?: string;
    questionCount?: number;
    ranked?: boolean;
  }): Promise<{ created: boolean }> {
    return this.ctx.blockConcurrencyWhile(async () => {
      this.ensureSchema();
      if (this.getRoomMeta()) {
        return { created: false };
      }
      const initialGameType: GameType = isGameType(input.gameType)
        ? input.gameType
        : "math";
      this.createRoomMeta(
        input.roomId,
        input.hostProfileId,
        initialGameType,
        normalizeQuizTopic(input.quizTopic, DEFAULT_QUIZ_TOPIC),
        initialGameType === "ttt"
          ? clampTttRounds(input.questionCount, DEFAULT_TTT_ROUNDS)
          : initialGameType === "flags"
            ? FLAG_QUESTION_COUNT
            : initialGameType === "sudoku"
              ? SUDOKU_PUZZLES_PER_MATCH
              : clampQuestionCount(input.questionCount, MIN_QUIZ_QUESTIONS),
        Date.now(),
        input.ranked === true,
      );
      await this.scheduleNextAlarm();
      return { created: true };
    });
  }

  async fetch(request: Request): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (request.method === "POST" && pathname === "/init") {
      const body = await parseJsonBody<{
        roomId?: unknown;
        hostProfileId?: unknown;
        gameType?: unknown;
        quizTopic?: unknown;
        questionCount?: unknown;
        ranked?: unknown;
      }>(request);
      const roomId =
        typeof body?.roomId === "string" ? body.roomId.trim().toUpperCase() : "";
      const hostProfileId =
        typeof body?.hostProfileId === "string" ? body.hostProfileId.trim() : "";
      if (!body || !roomId || !hostProfileId) {
        return errorResponse("roomId and hostProfileId are required", 400);
      }
      const result = await this.initializeRoom({
        roomId,
        hostProfileId,
        gameType: isGameType(body.gameType) ? body.gameType : undefined,
        quizTopic: typeof body.quizTopic === "string" ? body.quizTopic : undefined,
        questionCount:
          typeof body.questionCount === "number" ? body.questionCount : undefined,
        ranked: body.ranked === true,
      });
      return jsonResponse({ ok: true, ...result }, 200);
    }

    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("Expected Upgrade: websocket", { status: 426 });
    }

    const profileId = request.headers.get("X-Profile-Id")?.trim();
    const name = request.headers.get("X-Profile-Name")?.trim() || "Player";
    const avatarColor =
      request.headers.get("X-Profile-Color")?.trim() || "green";

    if (!profileId) {
      return new Response(
        JSON.stringify({ ok: false, error: "Unauthorized" }),
        {
          status: 401,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const url = new URL(request.url);
    const roomId = extractRoomId(request);
    const queryGameType = url.searchParams.get("gameType");
    const queryTz = url.searchParams.get("tzOffsetMinutes");
    const parsedTz =
      queryTz !== null && queryTz.trim() !== "" ? Number(queryTz) : undefined;

    return this.ctx.blockConcurrencyWhile(async () => {
      this.ensureSchema();
      const now = Date.now();
      let meta = this.getRoomMeta();
      const players = this.getPlayers();
      const existingPlayer = players.find((p) => p.profile_id === profileId);

      if (!existingPlayer && players.length >= 2) {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        server.accept();
        server.send(
          JSON.stringify({
            type: "error",
            code: "ROOM_FULL",
            message: "Room already has 2 players",
            serverTime: now,
          } satisfies DuelServerMessage),
        );
        server.close(1008, "Room is full");
        return new Response(null, { status: 101, webSocket: client });
      }

      // Replace any previous socket for this profileId
      const priorSockets = this.ctx.getWebSockets(profileId);
      for (const oldWs of priorSockets) {
        try {
          oldWs.close(1000, "Replaced by newer connection");
        } catch {
          // Ignore close errors on stale sockets
        }
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [profileId]);
      server.serializeAttachment({
        profileId,
        name,
        avatarColor,
      } satisfies SocketAttachment);

      if (!meta) {
        // Fallback for rooms nobody pre-created via /init (direct socket
        // connect): first connecter hosts, gameType from the connect query.
        const initialGameType: GameType = isGameType(queryGameType)
          ? queryGameType
          : "math";
        meta = this.createRoomMeta(
          roomId,
          profileId,
          initialGameType,
          DEFAULT_QUIZ_TOPIC,
          initialGameType === "ttt"
            ? DEFAULT_TTT_ROUNDS
            : initialGameType === "sudoku"
              ? SUDOKU_PUZZLES_PER_MATCH
              : MIN_QUIZ_QUESTIONS,
          now,
        );
      } else if (meta.phase === "lobby") {
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
          now,
        );
        meta = this.getRoomMeta()!;
      }

      if (!existingPlayer) {
        const isHost = meta.host_profile_id === profileId ? 1 : 0;
        const tzOffset =
          parsedTz !== undefined && Number.isFinite(parsedTz)
            ? clampTzOffsetMinutes(parsedTz)
            : 0;
        this.ctx.storage.sql.exec(
          `INSERT INTO players (
            profile_id, name, avatar_color, is_host, connected, disconnected_at,
            score, streak, pull_count, questions_answered, question_index,
            last_answer_at, tz_offset_minutes, rematch_state
          ) VALUES (?1, ?2, ?3, ?4, 1, NULL, 0, 0, 0, 0, 0, 0, ?5, 'none')`,
          profileId,
          name,
          avatarColor,
          isHost,
          tzOffset,
        );
      } else {
        if (parsedTz !== undefined && Number.isFinite(parsedTz)) {
          this.ctx.storage.sql.exec(
            `UPDATE players
             SET connected = 1,
                 disconnected_at = NULL,
                 name = ?1,
                 avatar_color = ?2,
                 tz_offset_minutes = ?3
             WHERE profile_id = ?4`,
            name,
            avatarColor,
            clampTzOffsetMinutes(parsedTz),
            profileId,
          );
        } else {
          this.ctx.storage.sql.exec(
            `UPDATE players
             SET connected = 1,
                 disconnected_at = NULL,
                 name = ?1,
                 avatar_color = ?2
             WHERE profile_id = ?3`,
            name,
            avatarColor,
            profileId,
          );
        }
      }

      const updatedPlayers = this.getPlayers();
      const currentPlayer = updatedPlayers.find(
        (p) => p.profile_id === profileId,
      )!;

      this.send(
        server,
        this.buildRoomStateMessage(meta, updatedPlayers, currentPlayer, now),
      );
      if (meta.phase === "playing" && meta.game_type === "sudoku") {
        this.sendSudokuState(server, meta, currentPlayer, now);
      }

      this.broadcast(
        {
          type: "player_presence",
          profileId,
          connected: true,
          disconnectedAt: null,
          players: updatedPlayers.map((p) => this.toPlayerSnapshot(p)),
          serverTime: now,
        },
        server,
      );

      await this.scheduleNextAlarm();

      return new Response(null, { status: 101, webSocket: client });
    });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") {
      this.sendError(ws, "INVALID_MESSAGE", "Binary messages are not supported");
      return;
    }

    let parsed: DuelClientMessage;
    try {
      parsed = JSON.parse(message) as DuelClientMessage;
    } catch {
      this.sendError(ws, "INVALID_JSON", "Malformed JSON message");
      return;
    }

    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      this.sendError(ws, "INVALID_MESSAGE", "Missing message type");
      return;
    }

    if (parsed.type === "ping") {
      this.send(ws, {
        type: "pong",
        clientTime: parsed.clientTime,
        serverTime: Date.now(),
      });
      return;
    }

    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment?.profileId) {
      this.sendError(ws, "UNAUTHORIZED", "Missing socket identity");
      return;
    }

    if (parsed.type === "start_game") {
      await this.handleStartGame(ws, attachment.profileId, parsed);
      return;
    }

    if (parsed.type === "rematch_request") {
      await this.handleRematchRequest(ws, attachment.profileId, parsed);
      return;
    }

    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const meta = this.getRoomMeta();
      const player = this.getPlayer(attachment.profileId);

      if (!meta || !player) {
        this.sendError(ws, "ROOM_NOT_FOUND", "Room state does not exist", now);
        return;
      }

      switch (parsed.type) {
        case "join":
          await this.handleJoinMessage(ws, meta, player, parsed, now);
          break;
        case "config_update":
          await this.handleConfigUpdate(ws, meta, player, parsed, now);
          break;
        case "answer":
          await this.handleAnswer(ws, meta, player, parsed, now);
          break;
        case "ttt_move":
          await this.handleTttMove(ws, meta, player, parsed, now);
          break;
        case "ttt_next_round":
          await this.handleTttNextRound(ws, meta, player, parsed, now);
          break;
        case "sudoku_move":
          await this.handleSudokuMove(ws, meta, player, parsed, now);
          break;
        case "rematch_decline":
          this.handleRematchDecline(ws, meta, player, now);
          break;
        case "emote":
          this.handleEmote(ws, player, parsed, now);
          break;
        case "leave_game":
          await this.handleLeaveGame(ws, meta, player, now);
          break;
        default:
          this.sendError(
            ws,
            "UNKNOWN_MESSAGE",
            "Unsupported message type",
            now,
          );
      }
    });
  }

  private handleEmote(
    ws: WebSocket,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "emote" }>,
    now: number,
  ): void {
    if (!isEmote(msg.emoji)) {
      this.sendError(ws, "INVALID_EMOTE", "Unsupported emote", now);
      return;
    }
    if (now - player.last_emote_at < EMOTE_RATE_LIMIT_MS) {
      // Drop spam silently: an error per suppressed emote would itself spam.
      return;
    }
    this.ctx.storage.sql.exec(
      "UPDATE players SET last_emote_at = ?1 WHERE profile_id = ?2",
      now,
      player.profile_id,
    );
    this.broadcast({
      type: "emote",
      profileId: player.profile_id,
      emoji: msg.emoji,
      serverTime: now,
    });
  }

  private async handleJoinMessage(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "join" }>,
    now: number,
  ): Promise<void> {
    this.updateTzOffset(player.profile_id, msg.tzOffsetMinutes);

    let updatedMeta = meta;
    if (meta.phase === "lobby" && player.is_host === 1 && meta.is_generating === 0) {
      const hasConfigChange =
        msg.gameType !== undefined ||
        msg.quizTopic !== undefined ||
        msg.questionCount !== undefined;

      if (hasConfigChange) {
        const { nextGameType, nextTopic, nextCount } = resolveConfig(meta, msg);

        this.ctx.storage.sql.exec(
          `UPDATE room_meta
           SET game_type = ?1, quiz_topic = ?2, question_count = ?3, last_activity_at = ?4
           WHERE id = 1`,
          nextGameType,
          nextTopic,
          nextCount,
          now,
        );
        updatedMeta = this.getRoomMeta()!;

        this.broadcast(
          {
            type: "config_updated",
            gameType: nextGameType,
            quizTopic: nextTopic,
            questionCount: nextCount,
            serverTime: now,
          },
          ws,
        );
        await this.scheduleNextAlarm();
      }
    }

    const updatedPlayers = this.getPlayers();
    const updatedPlayer = updatedPlayers.find(
      (p) => p.profile_id === player.profile_id,
    )!;
    this.send(
      ws,
      this.buildRoomStateMessage(updatedMeta, updatedPlayers, updatedPlayer, now),
    );
    if (updatedMeta.phase === "playing" && updatedMeta.game_type === "sudoku") {
      this.sendSudokuState(ws, updatedMeta, updatedPlayer, now);
    }
  }

  private async handleConfigUpdate(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "config_update" }>,
    now: number,
  ): Promise<void> {
    if (meta.phase !== "lobby") {
      this.sendError(
        ws,
        "INVALID_PHASE",
        "Configuration can only be updated in lobby",
        now,
      );
      return;
    }
    if (player.is_host !== 1) {
      this.sendError(
        ws,
        "NOT_HOST",
        "Only the host can update room configuration",
        now,
      );
      return;
    }
    if (meta.is_generating === 1) {
      this.sendError(
        ws,
        "GENERATING_QUIZ",
        "Cannot update configuration while quiz is generating",
        now,
      );
      return;
    }
    if (msg.gameType !== undefined && !isGameType(msg.gameType)) {
      this.sendError(ws, "INVALID_CONFIG", "Invalid gameType", now);
      return;
    }

    const { nextGameType, nextTopic, nextCount } = resolveConfig(meta, msg);

    this.ctx.storage.sql.exec(
      `UPDATE room_meta
       SET game_type = ?1, quiz_topic = ?2, question_count = ?3, last_activity_at = ?4
       WHERE id = 1`,
      nextGameType,
      nextTopic,
      nextCount,
      now,
    );

    this.broadcast({
      type: "config_updated",
      gameType: nextGameType,
      quizTopic: nextTopic,
      questionCount: nextCount,
      serverTime: now,
    });

    await this.scheduleNextAlarm();
  }

  private async handleStartGame(
    ws: WebSocket,
    profileId: string,
    msg: Extract<DuelClientMessage, { type: "start_game" }>,
  ): Promise<void> {
    let quizParams: { topic: string; count: number; gameType: GameType } | null =
      null;

    const canProceed = await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const meta = this.getRoomMeta();
      const player = this.getPlayer(profileId);

      if (!meta || !player) {
        this.sendError(ws, "ROOM_NOT_FOUND", "Room state does not exist", now);
        return false;
      }
      if (meta.phase !== "lobby") {
        this.sendError(
          ws,
          "INVALID_PHASE",
          "Game can only be started from lobby",
          now,
        );
        return false;
      }
      if (player.is_host !== 1) {
        this.sendError(ws, "NOT_HOST", "Only the host can start the game", now);
        return false;
      }
      if (meta.is_generating === 1) {
        this.sendError(
          ws,
          "GENERATING_QUIZ",
          "Quiz generation already in progress",
          now,
        );
        return false;
      }
      if (msg.gameType !== undefined && !isGameType(msg.gameType)) {
        this.sendError(ws, "INVALID_CONFIG", "Invalid gameType", now);
        return false;
      }

      this.updateTzOffset(profileId, msg.tzOffsetMinutes);

      const { nextGameType, nextTopic, nextCount } = resolveConfig(meta, msg);

      if (nextGameType === "quiz") {
        this.ctx.storage.sql.exec(
          `UPDATE room_meta
           SET game_type = ?1, quiz_topic = ?2, question_count = ?3,
               is_generating = 1, last_activity_at = ?4
           WHERE id = 1`,
          nextGameType,
          nextTopic,
          nextCount,
          now,
        );
        this.broadcast({
          type: "generating_quiz",
          isGenerating: true,
          topic: nextTopic,
          questionCount: nextCount,
          serverTime: now,
        });
        quizParams = { topic: nextTopic, count: nextCount, gameType: "quiz" };
        return true;
      }

      if (nextGameType === "flags") {
        // Flags questions are generated locally and deterministically from
        // the room seed — no external fetch and no generating_quiz broadcast.
        const storedQuestions = generateFlagQuestions(FLAG_QUESTION_COUNT, meta.seed);
        const actualCount = this.persistQuestions(storedQuestions);

        this.ctx.storage.sql.exec(
          `UPDATE room_meta
           SET game_type = ?1, quiz_topic = ?2, question_count = ?3,
               last_activity_at = ?4
           WHERE id = 1`,
          nextGameType,
          nextTopic,
          actualCount,
          now,
        );
        await this.transitionToCountdown(now);
        return false;
      }

      this.ctx.storage.sql.exec(
        `UPDATE room_meta
         SET game_type = ?1, quiz_topic = ?2, question_count = ?3
         WHERE id = 1`,
        nextGameType,
        nextTopic,
        nextCount,
      );
      await this.transitionToCountdown(now);
      return false;
    });

    if (!canProceed || !quizParams) {
      return;
    }

    const params: { topic: string; count: number } = quizParams;
    const result = await generateQuizQuestions(
      params.topic,
      params.count,
      this.env,
    );

    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const meta = this.getRoomMeta();
      if (!meta || meta.phase !== "lobby") {
        return;
      }

      if (!result.ok) {
        logEvent("quiz_generation_failed", {
          roomId: meta.room_id,
          topic: meta.quiz_topic,
          error: result.error,
        });
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET is_generating = 0, last_activity_at = ?1 WHERE id = 1",
          now,
        );
        this.broadcast({
          type: "generating_quiz",
          isGenerating: false,
          topic: meta.quiz_topic,
          questionCount: meta.question_count,
          serverTime: now,
        });
        this.broadcast({
          type: "error",
          code: "QUIZ_GENERATION_FAILED",
          message: result.error,
          serverTime: now,
        });
        await this.scheduleNextAlarm();
        return;
      }

      const actualCount = this.persistQuestions(
        result.questions.slice(0, params.count),
      );

      this.ctx.storage.sql.exec(
        `UPDATE room_meta
         SET is_generating = 0, question_count = ?1, last_activity_at = ?2
         WHERE id = 1`,
        actualCount,
        now,
      );

      this.broadcast({
        type: "generating_quiz",
        isGenerating: false,
        topic: meta.quiz_topic,
        questionCount: actualCount,
        serverTime: now,
      });

      await this.transitionToCountdown(now);
    });
  }

  private async transitionToCountdown(
    now: number,
    options?: { nextSeed?: number; nextRematchCount?: number },
  ): Promise<void> {
    const meta = this.getRoomMeta();
    if (!meta) {
      return;
    }

    const gameType = meta.game_type as GameType;
    const startedAt = now + COUNTDOWN_MS;
    const endsAt = startedAt + MODE_DURATION_MS[gameType];
    const seed = options?.nextSeed ?? meta.seed;
    const rematchCount = options?.nextRematchCount ?? meta.rematch_count;

    this.ctx.storage.sql.exec(
      `UPDATE players
       SET score = 0,
           streak = 0,
           pull_count = 0,
           questions_answered = 0,
           question_index = 0,
           last_answer_at = 0,
           rematch_state = 'none'`,
    );

    if (gameType === "ttt") {
      this.resetTttState();
    }
    if (gameType === "sudoku") {
      this.resetSudokuProgress();
    }

    this.ctx.storage.sql.exec(
      `UPDATE room_meta
       SET phase = 'countdown',
           seed = ?1,
           rematch_count = ?2,
           started_at = ?3,
           ends_at = ?4,
           last_activity_at = ?5,
           stats_persisted = 0,
           is_generating = 0,
           winner_id = NULL,
           tied = 0,
           end_reason = NULL,
           final_scores_json = NULL
       WHERE id = 1`,
      seed,
      rematchCount,
      startedAt,
      endsAt,
      now,
    );

    await this.scheduleNextAlarm();

    logEvent("match_started", {
      roomId: meta.room_id,
      gameType,
      seed,
      rematchCount,
    });

    // Ship question 0 with game_starting (during the countdown) instead of
    // only sending it from the countdown alarm, so both phones hold it before
    // play begins — no "loading question" head start for the faster device.
    // Re-read meta so rematch seed / just-updated question_count apply.
    const updatedMeta = this.getRoomMeta() ?? meta;
    const firstQuestion =
      gameType === "ttt" ? null : this.buildQuestionPayload(updatedMeta, 0);

    this.broadcast({
      type: "game_starting",
      gameType,
      seed,
      quizTopic: meta.quiz_topic,
      questionCount: updatedMeta.question_count,
      rematchCount,
      startedAt,
      endsAt,
      firstQuestion,
      serverTime: now,
    });

    if (gameType === "sudoku") {
      const players = this.getPlayers();
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() as SocketAttachment | null;
        const player = attachment?.profileId
          ? players.find((p) => p.profile_id === attachment.profileId)
          : undefined;
        if (player) {
          this.sendSudokuState(ws, updatedMeta, player, now);
        }
      }
    }
  }

  private async handleAnswer(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "answer" }>,
    now: number,
  ): Promise<void> {
    if (meta.game_type === "ttt" || meta.game_type === "sudoku") {
      this.sendError(
        ws,
        "INVALID_MODE",
        "Answers are not valid in this mode",
        now,
      );
      return;
    }
    if (meta.phase !== "playing") {
      this.sendError(ws, "NOT_PLAYING", "Match is not currently playing", now);
      return;
    }

    if (meta.started_at === null || now < meta.started_at) {
      this.sendError(
        ws,
        "MATCH_NOT_STARTED",
        "Match countdown has not finished",
        now,
      );
      return;
    }

    if (meta.ends_at !== null && now > meta.ends_at + ANSWER_GRACE_MS) {
      this.sendError(ws, "TIME_EXPIRED", "Match time has expired", now);
      return;
    }

    if (
      typeof msg.questionIndex !== "number" ||
      !Number.isInteger(msg.questionIndex) ||
      msg.questionIndex !== player.question_index
    ) {
      this.sendError(
        ws,
        "INVALID_QUESTION_INDEX",
        "Unexpected questionIndex",
        now,
      );
      return;
    }

    if (
      isStoredQuestionMode(meta.game_type) &&
      player.questions_answered >= meta.question_count
    ) {
      this.sendError(
        ws,
        "QUIZ_ALREADY_FINISHED",
        "All questions have already been answered",
        now,
      );
      return;
    }

    // Server-authoritative scoring: the phone still paints right/wrong
    // instantly from the shipped correctAnswer, but the totals the opponent
    // sees are recomputed here from the question this DO already holds.
    const question = this.buildQuestionPayload(
      meta,
      player.question_index,
      false,
    );
    if (!question) {
      this.sendError(
        ws,
        "QUESTION_NOT_FOUND",
        "Question is no longer available",
        now,
      );
      return;
    }
    if (
      !question.options.some((option) =>
        matchesOption(option, msg.selectedOption),
      )
    ) {
      this.sendError(
        ws,
        "INVALID_OPTION",
        "Selected option is not part of this question",
        now,
      );
      return;
    }

    const correct = matchesOption(msg.selectedOption, question.correctAnswer);
    const outcome = computeAnswerOutcome({
      correct,
      isTug: meta.game_type === "tug",
      state: {
        score: player.score,
        streak: player.streak,
        pullCount: player.pull_count,
        questionsAnswered: player.questions_answered,
      },
    });
    const newQuestionIndex = player.question_index + 1;

    this.ctx.storage.sql.exec(
      `UPDATE players
       SET score = ?1,
           streak = ?2,
           pull_count = ?3,
           questions_answered = ?4,
           question_index = ?5,
           last_answer_at = ?6
       WHERE profile_id = ?7`,
      outcome.score,
      outcome.streak,
      outcome.pullCount,
      outcome.questionsAnswered,
      newQuestionIndex,
      now,
      player.profile_id,
    );

    this.ctx.storage.sql.exec(
      "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
      now,
    );

    const updatedPlayers = this.getPlayers();
    const netRopePosition = this.computeNetRopePosition(updatedPlayers);

    this.broadcast({
      type: "score_update",
      players: updatedPlayers.map((p) => ({
        profileId: p.profile_id,
        score: p.score,
        streak: p.streak,
        pullCount: p.pull_count,
        questionsAnswered: p.questions_answered,
      })),
      netRopePosition,
      serverTime: now,
    });

    if (
      meta.game_type === "tug" &&
      Math.abs(netRopePosition) >= TUG_WIN_THRESHOLD
    ) {
      const host = updatedPlayers.find((p) => p.is_host === 1);
      const guest = updatedPlayers.find((p) => p.is_host === 0);
      const forcedWinnerId =
        netRopePosition >= TUG_WIN_THRESHOLD
          ? (host?.profile_id ?? player.profile_id)
          : (guest?.profile_id ?? player.profile_id);
      await this.finishMatch({
        reason: "tug_win",
        now,
        forcedWinnerId,
      });
      return;
    }

    if (isStoredQuestionMode(meta.game_type)) {
      const allFinished =
        updatedPlayers.length > 0 &&
        updatedPlayers.every(
          (p) => p.questions_answered >= meta.question_count,
        );
      if (allFinished) {
        await this.finishMatch({
          reason: "quiz_complete",
          now,
        });
        return;
      }
    }

  }

  private async handleTttMove(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "ttt_move" }>,
    now: number,
  ): Promise<void> {
    if (meta.game_type !== "ttt") {
      this.sendError(ws, "INVALID_MODE", "tic-tac-toe moves are only valid in ttt mode", now);
      return;
    }
    if (meta.phase !== "playing") {
      this.sendError(ws, "NOT_PLAYING", "Match is not currently playing", now);
      return;
    }
    if (meta.started_at === null || now < meta.started_at) {
      this.sendError(ws, "MATCH_NOT_STARTED", "Match countdown has not finished", now);
      return;
    }
    if (meta.ends_at !== null && now > meta.ends_at + ANSWER_GRACE_MS) {
      this.sendError(ws, "TIME_EXPIRED", "Match time has expired", now);
      return;
    }

    let row = this.getTttStateRow();
    if (!row) {
      this.resetTttState();
      row = this.getTttStateRow();
    }
    if (!row) {
      this.sendError(ws, "ROOM_NOT_FOUND", "tic-tac-toe state does not exist", now);
      return;
    }

    const roundDecided = row.round_winner_id !== null || row.round_draw === 1;
    if (roundDecided) {
      this.broadcastTttState(now);
      this.sendError(ws, "ROUND_OVER", "This round has already been decided", now);
      return;
    }

    if (row.turn_profile_id !== player.profile_id) {
      this.sendError(ws, "NOT_YOUR_TURN", "It is not your turn", now);
      return;
    }

    const cellIndex = msg.cellIndex;
    if (
      typeof cellIndex !== "number" ||
      !Number.isInteger(cellIndex) ||
      cellIndex < 0 ||
      cellIndex > 8
    ) {
      this.sendError(ws, "INVALID_CELL", "cellIndex must be an integer between 0 and 8", now);
      return;
    }

    const board = this.parseTttBoard(row.board_json);
    if (board[cellIndex] !== null) {
      this.sendError(ws, "CELL_OCCUPIED", "That cell is already occupied", now);
      return;
    }

    const players = this.getPlayers();
    const host = players.find((p) => p.is_host === 1);
    const guest = players.find((p) => p.is_host === 0);
    const isHost = player.is_host === 1 || player.profile_id === meta.host_profile_id;
    const symbol = isHost ? "X" : "O";
    const nextBoard = applyTttMove(board, cellIndex, symbol);
    if (!nextBoard) {
      this.sendError(ws, "CELL_OCCUPIED", "That move is not allowed", now);
      return;
    }

    const winner = getTttRoundWinner(nextBoard);
    const roundsTotal = clampTttRounds(meta.question_count, DEFAULT_TTT_ROUNDS);
    let hostWins = row.host_wins;
    let guestWins = row.guest_wins;
    let roundWinnerId: string | null = null;
    let roundDraw = false;
    let turnProfileId: string | null = null;
    let roundWonByHost = false;
    let roundWonByGuest = false;

    if (winner === "X" || winner === "O") {
      const winnerPlayer = winner === "X" ? host : guest;
      roundWinnerId = winnerPlayer?.profile_id ?? null;
      if (winner === "X") {
        hostWins += 1;
        roundWonByHost = true;
        if (winnerPlayer) {
          this.ctx.storage.sql.exec(
            "UPDATE players SET score = ?1 WHERE profile_id = ?2",
            hostWins,
            winnerPlayer.profile_id,
          );
        }
      } else {
        guestWins += 1;
        roundWonByGuest = true;
        if (winnerPlayer) {
          this.ctx.storage.sql.exec(
            "UPDATE players SET score = ?1 WHERE profile_id = ?2",
            guestWins,
            winnerPlayer.profile_id,
          );
        }
      }
    } else if (winner === "draw") {
      roundDraw = true;
    } else {
      const other = players.find((p) => p.profile_id !== player.profile_id);
      turnProfileId = other?.profile_id ?? null;
    }

    this.saveTttStateRow({
      board: nextBoard,
      turnProfileId,
      roundNumber: row.round_number,
      starterProfileId: row.starter_profile_id,
      hostWins,
      guestWins,
      roundWinnerId,
      roundDraw,
    });

    this.ctx.storage.sql.exec(
      "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
      now,
    );

    // Clients must see the winning board before any match_end.
    this.broadcastTttState(now);

    if (roundWonByHost || roundWonByGuest) {
      this.broadcastScoreUpdate(now);
    }

    const decided = winner !== null;
    if (!decided) {
      return;
    }

    const clinchedWinnerId =
      hostWins > roundsTotal / 2
        ? host?.profile_id ?? meta.host_profile_id
        : guestWins > roundsTotal / 2
          ? guest?.profile_id ?? null
          : null;
    const isFinalRound = row.round_number >= roundsTotal;

    if (clinchedWinnerId) {
      await this.finishMatch({
        reason: "ttt_complete",
        now,
        forcedWinnerId: clinchedWinnerId,
      });
      return;
    }

    if (isFinalRound) {
      let forcedWinnerId: string | null = null;
      if (hostWins > guestWins) {
        forcedWinnerId = host?.profile_id ?? meta.host_profile_id;
      } else if (guestWins > hostWins) {
        forcedWinnerId = guest?.profile_id ?? null;
      }
      await this.finishMatch({
        reason: "ttt_complete",
        now,
        forcedWinnerId,
      });
    }
  }

  private async handleTttNextRound(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "ttt_next_round" }>,
    now: number,
  ): Promise<void> {
    if (meta.game_type !== "ttt") {
      this.sendError(ws, "INVALID_MODE", "tic-tac-toe is only valid in ttt mode", now);
      return;
    }

    let row = this.getTttStateRow();
    if (!row) {
      this.resetTttState();
      row = this.getTttStateRow();
    }
    if (!row) {
      return;
    }

    const roundsTotal = clampTttRounds(meta.question_count, DEFAULT_TTT_ROUNDS);
    const roundDecided = row.round_winner_id !== null || row.round_draw === 1;
    const matchDecided = this.isTttMatchDecided(
      row.host_wins,
      row.guest_wins,
      roundsTotal,
      row.round_number,
      row.round_winner_id,
      row.round_draw === 1,
    );

    // Idempotent: duplicates / premature calls just re-broadcast the snapshot.
    if (
      !roundDecided ||
      matchDecided ||
      meta.phase !== "playing" ||
      msg.round !== row.round_number ||
      row.round_number >= roundsTotal
    ) {
      this.broadcastTttState(now);
      return;
    }

    const players = this.getPlayers();
    const hostId = players.find((p) => p.is_host === 1)?.profile_id ?? meta.host_profile_id;
    const guestId = players.find((p) => p.is_host === 0)?.profile_id ?? null;
    const starterProfileId =
      row.starter_profile_id === hostId ? guestId ?? hostId : hostId;
    const nextRound = row.round_number + 1;

    this.saveTttStateRow({
      board: createTttBoard(),
      turnProfileId: starterProfileId,
      roundNumber: nextRound,
      starterProfileId,
      hostWins: row.host_wins,
      guestWins: row.guest_wins,
      roundWinnerId: null,
      roundDraw: false,
    });

    this.ctx.storage.sql.exec(
      "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
      now,
    );

    this.broadcastTttState(now);
  }

  private async handleSudokuMove(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    msg: Extract<DuelClientMessage, { type: "sudoku_move" }>,
    now: number,
  ): Promise<void> {
    if (meta.game_type !== "sudoku") {
      this.sendError(ws, "INVALID_MODE", "Sudoku moves are only valid in sudoku mode", now);
      return;
    }
    if (meta.phase !== "playing") {
      this.sendError(ws, "NOT_PLAYING", "Match is not currently playing", now);
      return;
    }
    if (meta.started_at === null || now < meta.started_at) {
      this.sendError(ws, "MATCH_NOT_STARTED", "Match countdown has not finished", now);
      return;
    }
    if (meta.ends_at !== null && now > meta.ends_at + ANSWER_GRACE_MS) {
      this.sendError(ws, "TIME_EXPIRED", "Match time has expired", now);
      return;
    }
    if (player.questions_answered >= SUDOKU_PUZZLES_PER_MATCH) {
      this.sendError(ws, "ALREADY_FINISHED", "All puzzles are already solved", now);
      return;
    }

    const progress = this.getSudokuProgress(player.profile_id);
    if (!progress) {
      this.sendError(ws, "ROOM_NOT_FOUND", "Sudoku progress does not exist", now);
      return;
    }

    const { puzzleIndex, cellIndex, value } = msg;
    if (
      typeof puzzleIndex !== "number" ||
      !Number.isInteger(puzzleIndex) ||
      puzzleIndex !== progress.puzzle_index
    ) {
      this.sendError(ws, "INVALID_PUZZLE_INDEX", "Unexpected puzzleIndex", now);
      return;
    }
    if (
      typeof cellIndex !== "number" ||
      !Number.isInteger(cellIndex) ||
      cellIndex < 0 ||
      cellIndex >= SUDOKU_CELLS
    ) {
      this.sendError(
        ws,
        "INVALID_CELL",
        "cellIndex must be an integer between 0 and 15",
        now,
      );
      return;
    }
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > SUDOKU_SIZE
    ) {
      this.sendError(ws, "INVALID_VALUE", "value must be an integer between 1 and 4", now);
      return;
    }

    // Re-derived from the room seed (the client derives the same puzzle
    // locally for instant feedback; this DO stays authoritative for score,
    // opponent sync and match completion). Scoring is the shared helper.
    const puzzle = generateSudokuPuzzle(puzzleIndex, meta.seed);
    if (puzzle.givens[cellIndex] !== null) {
      this.sendError(ws, "CELL_FIXED", "That cell is a given clue", now);
      return;
    }

    const board = this.parseSudokuBoard(progress.board_json);
    if (board[cellIndex] !== null) {
      this.sendError(ws, "CELL_OCCUPIED", "That cell is already filled", now);
      return;
    }

    const result = applySudokuMove(puzzle, board, cellIndex, value, player.score);

    if (!result.correct) {
      // Wrong value: small penalty, the cell stays empty.
      this.ctx.storage.sql.exec(
        "UPDATE players SET score = ?1, last_answer_at = ?2 WHERE profile_id = ?3",
        result.score,
        now,
        player.profile_id,
      );
      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
        now,
      );
      this.broadcastScoreUpdate(now);
      const updated = this.getPlayer(player.profile_id);
      if (updated) {
        this.sendSudokuState(ws, meta, updated, now);
      }
      return;
    }

    const gained = result.gained;

    let nextPuzzleIndex = progress.puzzle_index;
    let nextAnswered = player.questions_answered;
    let nextBoard = result.board;
    if (result.puzzleComplete) {
      nextAnswered = progress.puzzle_index + 1;
      if (nextAnswered < SUDOKU_PUZZLES_PER_MATCH) {
        nextPuzzleIndex = progress.puzzle_index + 1;
        nextBoard = this.emptySudokuBoard();
      }
    }

    this.ctx.storage.sql.exec(
      `UPDATE players
       SET score = ?1, pull_count = ?2, questions_answered = ?3, last_answer_at = ?4
       WHERE profile_id = ?5`,
      player.score + gained,
      player.pull_count + 1,
      nextAnswered,
      now,
      player.profile_id,
    );
    this.ctx.storage.sql.exec(
      `UPDATE sudoku_progress
       SET puzzle_index = ?1, board_json = ?2
       WHERE profile_id = ?3`,
      nextPuzzleIndex,
      JSON.stringify(nextBoard),
      player.profile_id,
    );
    this.ctx.storage.sql.exec(
      "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
      now,
    );

    this.broadcastScoreUpdate(now);
    const updated = this.getPlayer(player.profile_id);
    if (updated) {
      this.sendSudokuState(ws, meta, updated, now);
    }

    if (nextAnswered >= SUDOKU_PUZZLES_PER_MATCH) {
      const players = this.getPlayers();
      const everyoneDone =
        players.length >= 2 &&
        players.every((p) => p.questions_answered >= SUDOKU_PUZZLES_PER_MATCH);
      if (everyoneDone) {
        // Same waiting semantics as quiz: the last solver ends the match.
        await this.finishMatch({ reason: "quiz_complete", now });
      }
    }
  }

  private async handleRematchRequest(
    ws: WebSocket,
    profileId: string,
    msg: Extract<DuelClientMessage, { type: "rematch_request" }>,
  ): Promise<void> {
    let shouldGenerateQuiz: {
      topic: string;
      count: number;
      nextSeed: number;
      nextRematchCount: number;
    } | null = null;

    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const meta = this.getRoomMeta();
      const player = this.getPlayer(profileId);

      if (!meta || !player) {
        this.sendError(ws, "ROOM_NOT_FOUND", "Room state does not exist", now);
        return;
      }
      if (meta.phase !== "finished") {
        this.sendError(
          ws,
          "INVALID_PHASE",
          "Rematch can only be requested after match finishes",
          now,
        );
        return;
      }
      if (meta.is_generating === 1) {
        this.sendError(
          ws,
          "GENERATING_QUIZ",
          "Rematch quiz is already generating",
          now,
        );
        return;
      }

      this.updateTzOffset(profileId, msg.tzOffsetMinutes);

      this.ctx.storage.sql.exec(
        "UPDATE players SET rematch_state = 'requested' WHERE profile_id = ?1",
        profileId,
      );

      const updatedPlayers = this.getPlayers();
      this.broadcastRematchState(updatedPlayers, now);

      const bothRequested =
        updatedPlayers.length >= 2 &&
        updatedPlayers.every((p) => p.rematch_state === "requested");

      if (!bothRequested) {
        return;
      }

      const nextSeed = (meta.seed + REMATCH_SEED_PRIME) % SEED_MODULUS;
      const nextRematchCount = meta.rematch_count + 1;

      if (meta.game_type === "flags") {
        // Flags rematch questions are generated locally from the next seed
        // — no external fetch and no generating_quiz broadcast.
        const storedQuestions = generateFlagQuestions(
          FLAG_QUESTION_COUNT,
          nextSeed,
        );
        const actualCount = this.persistQuestions(storedQuestions);
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET question_count = ?1 WHERE id = 1",
          actualCount,
        );
        await this.transitionToCountdown(now, {
          nextSeed,
          nextRematchCount,
        });
        return;
      }

      if (meta.game_type === "quiz") {
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET is_generating = 1 WHERE id = 1",
        );
        this.broadcast({
          type: "generating_quiz",
          isGenerating: true,
          topic: meta.quiz_topic,
          questionCount: meta.question_count,
          serverTime: now,
        });
        shouldGenerateQuiz = {
          topic: meta.quiz_topic,
          count: meta.question_count,
          nextSeed,
          nextRematchCount,
        };
        return;
      }

      await this.transitionToCountdown(now, {
        nextSeed,
        nextRematchCount,
      });
    });

    if (!shouldGenerateQuiz) {
      return;
    }

    const rematchQuiz: {
      topic: string;
      count: number;
      nextSeed: number;
      nextRematchCount: number;
    } = shouldGenerateQuiz;

    const result = await generateQuizQuestions(
      rematchQuiz.topic,
      rematchQuiz.count,
      this.env,
    );

    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const meta = this.getRoomMeta();
      if (!meta || meta.phase !== "finished") {
        return;
      }

      if (!result.ok) {
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET is_generating = 0 WHERE id = 1",
        );
        this.ctx.storage.sql.exec(
          "UPDATE players SET rematch_state = 'none'",
        );
        const players = this.getPlayers();
        this.broadcast({
          type: "generating_quiz",
          isGenerating: false,
          topic: meta.quiz_topic,
          questionCount: meta.question_count,
          serverTime: now,
        });
        this.broadcastRematchState(players, now);
        this.broadcast({
          type: "error",
          code: "QUIZ_GENERATION_FAILED",
          message: result.error,
          serverTime: now,
        });
        return;
      }

      const actualCount = this.persistQuestions(
        result.questions.slice(0, rematchQuiz.count),
      );

      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET is_generating = 0, question_count = ?1 WHERE id = 1",
        actualCount,
      );

      this.broadcast({
        type: "generating_quiz",
        isGenerating: false,
        topic: meta.quiz_topic,
        questionCount: actualCount,
        serverTime: now,
      });

      await this.transitionToCountdown(now, {
        nextSeed: rematchQuiz.nextSeed,
        nextRematchCount: rematchQuiz.nextRematchCount,
      });
    });
  }

  private handleRematchDecline(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    now: number,
  ): void {
    if (meta.phase !== "finished") {
      this.sendError(
        ws,
        "INVALID_PHASE",
        "Rematch can only be declined after match finishes",
        now,
      );
      return;
    }
    if (meta.is_generating === 1) {
      this.sendError(
        ws,
        "GENERATING_QUIZ",
        "Rematch quiz is already generating",
        now,
      );
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE players SET rematch_state = 'declined' WHERE profile_id = ?1",
      player.profile_id,
    );

    const updatedPlayers = this.getPlayers();
    this.broadcastRematchState(updatedPlayers, now);
  }

  // Explicit leave: unlike a bare socket drop (which only forfeits via the
  // ABANDON_TIMEOUT_MS alarm in countdown/playing), this finishes the match
  // for the opponent immediately. Idempotent: finishMatch no-ops once the
  // room is finished, so a double leave_game — or one sent right before the
  // socket closes and handleSocketDisconnect also runs — cannot re-finish.
  // In lobby/finished there is no match to end: just record presence, exactly
  // like handleSocketDisconnect does in those phases (including no host
  // promotion when the lobby host leaves — the remaining player keeps their
  // is_host flag, mirroring a host socket-close today).
  private async handleLeaveGame(
    ws: WebSocket,
    meta: RoomMetaRow,
    player: PlayerRow,
    now: number,
  ): Promise<void> {
    const opponent =
      this.getPlayers().find((p) => p.profile_id !== player.profile_id) ??
      null;

    // Mark disconnected first so finishMatch's both-disconnected-forfeit
    // check and the presence snapshot below see accurate state. Setting
    // disconnected_at in lobby/finished is inert: scheduleNextAlarm only
    // consumes it as an abandon deadline in countdown/playing.
    this.ctx.storage.sql.exec(
      "UPDATE players SET connected = 0, disconnected_at = ?1 WHERE profile_id = ?2",
      now,
      player.profile_id,
    );

    if (meta.phase === "lobby") {
      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
        now,
      );
    }

    const updatedPlayers = this.getPlayers();
    this.broadcast(
      {
        type: "player_presence",
        profileId: player.profile_id,
        connected: false,
        disconnectedAt: now,
        players: updatedPlayers.map((p) => this.toPlayerSnapshot(p)),
        serverTime: now,
      },
      ws,
    );

    if (
      (meta.phase === "countdown" || meta.phase === "playing") &&
      opponent
    ) {
      // Broadcasts match_end (reason "forfeit") to both sockets; the
      // leaver's client navigates away on receipt/confirm anyway.
      await this.finishMatch({
        reason: "forfeit",
        now,
        forcedWinnerId: opponent.profile_id,
      });
      return;
    }

    await this.scheduleNextAlarm();
  }

  private async finishMatch(params: {
    reason: MatchEndReason;
    now: number;
    forcedWinnerId?: string | null;
  }): Promise<void> {
    const meta = this.getRoomMeta();
    if (!meta || meta.phase === "finished") {
      return;
    }

    const { reason, now, forcedWinnerId } = params;
    const players = this.getPlayers();
    const netRopePosition = this.computeNetRopePosition(players);

    let winnerId: string | null = null;
    let tied = false;

    if (forcedWinnerId !== undefined) {
      winnerId = forcedWinnerId;
      tied = forcedWinnerId === null;
    } else if (reason === "tug_win") {
      const host = players.find((p) => p.is_host === 1);
      const guest = players.find((p) => p.is_host === 0);
      if (netRopePosition >= TUG_WIN_THRESHOLD && host) {
        winnerId = host.profile_id;
      } else if (netRopePosition <= -TUG_WIN_THRESHOLD && guest) {
        winnerId = guest.profile_id;
      } else {
        tied = true;
      }
    } else if (players.length === 1) {
      winnerId = players[0].profile_id;
      tied = false;
    } else if (players.length >= 2) {
      const [p1, p2] = players;
      if (meta.game_type === "tug" && netRopePosition !== 0) {
        const host = players.find((p) => p.is_host === 1);
        const guest = players.find((p) => p.is_host === 0);
        if (netRopePosition > 0 && host) {
          winnerId = host.profile_id;
        } else if (netRopePosition < 0 && guest) {
          winnerId = guest.profile_id;
        }
      } else if (p1.score > p2.score) {
        winnerId = p1.profile_id;
      } else if (p2.score > p1.score) {
        winnerId = p2.profile_id;
      } else {
        winnerId = null;
        tied = true;
      }
    }

    logEvent("match_finished", {
      roomId: meta.room_id,
      gameType: meta.game_type,
      reason,
      winnerId,
      tied,
    });

    const bothDisconnectedForfeit =
      reason === "forfeit" &&
      players.length > 0 &&
      players.every((p) => p.connected === 0);

    const shouldPersistD1 =
      meta.stats_persisted === 0 &&
      players.length === 2 &&
      !bothDisconnectedForfeit;

    // Mark stats_persisted immediately inside blockConcurrencyWhile to ensure idempotency
    if (meta.stats_persisted === 0) {
      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET stats_persisted = 1 WHERE id = 1",
      );
    }

    const finalScores: Record<string, FinalPlayerScore> = {};

    if (shouldPersistD1) {
      const [p1, p2] = players;
      const existingRowsById = new Map<string, D1ProfileStatsRow>();

      try {
        const d1Result = await this.env.DB.prepare(
          `SELECT id, wins, losses, streak_count, streak_days
           FROM profiles
           WHERE id IN (?1, ?2)`,
        )
          .bind(p1.profile_id, p2.profile_id)
          .all<D1ProfileStatsRow>();

        for (const row of d1Result.results ?? []) {
          existingRowsById.set(row.id, row);
        }
      } catch (err) {
        console.error("Failed to fetch profiles from D1:", err);
      }

      const statements: D1PreparedStatement[] = [];

      for (const p of players) {
        const existing = existingRowsById.get(p.profile_id);
        const computed = computeUpdatedPlayerStats({
          won: !tied && winnerId === p.profile_id,
          tied,
          currentWins: existing?.wins ?? 0,
          currentLosses: existing?.losses ?? 0,
          currentStreakCount: existing?.streak_count ?? 0,
          currentStreakDays: existing?.streak_days ?? "",
          nowMs: now,
          tzOffsetMinutes: p.tz_offset_minutes,
        });

        finalScores[p.profile_id] = {
          profileId: p.profile_id,
          name: p.name,
          avatarColor: p.avatar_color,
          isHost: p.is_host === 1,
          score: p.score,
          pullCount: p.pull_count,
          questionsAnswered: p.questions_answered,
          wins: computed.wins,
          losses: computed.losses,
          streakCount: computed.streakCount,
          streakDays: computed.streakDays,
          streakUpdated: computed.streakUpdated,
        };

        if (existing) {
          statements.push(
            this.env.DB.prepare(
              `UPDATE profiles
               SET wins = ?1,
                   losses = ?2,
                   streak_count = ?3,
                   last_game_played_at = ?4,
                   streak_days = ?5
               WHERE id = ?6`,
            ).bind(
              computed.wins,
              computed.losses,
              computed.streakCount,
              computed.lastGamePlayedAt,
              computed.streakDays,
              p.profile_id,
            ),
          );
        }
      }

      // Ranked quick matches: Elo is per game type and rides the same D1
      // batch as the win/loss stats, so both updates are atomic.
      if (meta.ranked === 1) {
        const outcomeForP1: 0 | 0.5 | 1 = tied
          ? 0.5
          : winnerId === p1.profile_id
            ? 1
            : winnerId === p2.profile_id
              ? 0
              : 0.5;
        try {
          const ratingRows = await this.env.DB.prepare(
            `SELECT profile_id, rating FROM player_ratings
             WHERE game_type = ?1 AND profile_id IN (?2, ?3)`,
          )
            .bind(meta.game_type, p1.profile_id, p2.profile_id)
            .all<{ profile_id: string; rating: number }>();
          const ratings = new Map(
            (ratingRows.results ?? []).map((row) => [row.profile_id, row.rating]),
          );
          const p1Before = ratings.get(p1.profile_id) ?? 1000;
          const p2Before = ratings.get(p2.profile_id) ?? 1000;
          const elo = computeElo(p1Before, p2Before, outcomeForP1);

          finalScores[p1.profile_id].ratingDelta = elo.self - p1Before;
          finalScores[p1.profile_id].ratingAfter = elo.self;
          finalScores[p2.profile_id].ratingDelta = elo.opp - p2Before;
          finalScores[p2.profile_id].ratingAfter = elo.opp;

          const ratingUpdates = [
            { player: p1, after: elo.self, won: outcomeForP1 === 1, lost: outcomeForP1 === 0 },
            { player: p2, after: elo.opp, won: outcomeForP1 === 0, lost: outcomeForP1 === 1 },
          ];
          for (const update of ratingUpdates) {
            statements.push(
              this.env.DB.prepare(
                `INSERT INTO player_ratings (profile_id, game_type, rating, wins, losses, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(profile_id, game_type) DO UPDATE SET
                   rating = excluded.rating,
                   wins = player_ratings.wins + excluded.wins,
                   losses = player_ratings.losses + excluded.losses,
                   updated_at = excluded.updated_at`,
              ).bind(
                update.player.profile_id,
                meta.game_type,
                update.after,
                update.won ? 1 : 0,
                update.lost ? 1 : 0,
                now,
              ),
            );
          }

          logEvent("elo_updated", {
            roomId: meta.room_id,
            gameType: meta.game_type,
            p1: elo.self,
            p2: elo.opp,
          });
        } catch (err) {
          console.error("Failed to update Elo ratings:", err);
        }
      }

      const hostPlayer = players.find((p) => p.is_host === 1) ?? players[0];
      const guestPlayer =
        players.find((p) => p.profile_id !== hostPlayer.profile_id) ??
        players[1];

      statements.push(
        this.env.DB.prepare(
          `INSERT INTO matches (
            id, room_id, game_type, player1_id, player2_id,
            winner_id, p1_score, p2_score, reason, finished_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        ).bind(
          crypto.randomUUID(),
          meta.room_id,
          meta.game_type,
          hostPlayer.profile_id,
          guestPlayer.profile_id,
          winnerId,
          hostPlayer.score,
          guestPlayer.score,
          reason,
          now,
        ),
      );

      if (statements.length > 0) {
        try {
          await this.env.DB.batch(statements);
        } catch (err) {
          console.error("Failed to batch persist match stats to D1:", err);
        }
      }
    } else {
      for (const p of players) {
        finalScores[p.profile_id] = {
          profileId: p.profile_id,
          name: p.name,
          avatarColor: p.avatar_color,
          isHost: p.is_host === 1,
          score: p.score,
          pullCount: p.pull_count,
          questionsAnswered: p.questions_answered,
          wins: 0,
          losses: 0,
          streakCount: 0,
          streakDays: "",
          streakUpdated: false,
        };
      }
    }

    this.ctx.storage.sql.exec(
      `UPDATE room_meta
       SET phase = 'finished',
           last_activity_at = ?1,
           winner_id = ?2,
           tied = ?3,
           end_reason = ?4,
           final_scores_json = ?5
       WHERE id = 1`,
      now,
      winnerId,
      tied ? 1 : 0,
      reason,
      JSON.stringify(finalScores),
    );

    this.broadcast({
      type: "match_end",
      winnerId,
      tied,
      reason,
      finalScores,
      netRopePosition,
      rematchCount: meta.rematch_count,
      serverTime: now,
    });

    await this.scheduleNextAlarm();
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
    await this.handleSocketDisconnect(ws);
  }

  private async handleSocketDisconnect(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment?.profileId) {
      return;
    }

    await this.ctx.blockConcurrencyWhile(async () => {
      const remaining = this.ctx
        .getWebSockets(attachment.profileId)
        .filter((s) => s !== ws);
      if (remaining.length > 0) {
        // Newer socket already replaced this one
        return;
      }

      const meta = this.getRoomMeta();
      const player = this.getPlayer(attachment.profileId);
      if (!meta || !player) {
        return;
      }

      const now = Date.now();
      const trackAbandon =
        meta.phase === "countdown" || meta.phase === "playing";
      const disconnectedAt = trackAbandon ? now : null;

      this.ctx.storage.sql.exec(
        "UPDATE players SET connected = 0, disconnected_at = ?1 WHERE profile_id = ?2",
        disconnectedAt,
        attachment.profileId,
      );

      if (meta.phase === "lobby") {
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET last_activity_at = ?1 WHERE id = 1",
          now,
        );
      }

      const updatedPlayers = this.getPlayers();
      this.broadcast(
        {
          type: "player_presence",
          profileId: attachment.profileId,
          connected: false,
          disconnectedAt,
          players: updatedPlayers.map((p) => this.toPlayerSnapshot(p)),
          serverTime: now,
        },
        ws,
      );

      await this.scheduleNextAlarm();
    });
  }

  private findAbandoned(
    players: PlayerRow[],
    effectiveNow: number,
  ): PlayerRow | undefined {
    return players.find(
      (p) =>
        p.connected === 0 &&
        p.disconnected_at !== null &&
        effectiveNow >= p.disconnected_at + ABANDON_TIMEOUT_MS,
    );
  }

  async alarm(): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      this.ensureSchema();
      const meta = this.getRoomMeta();
      if (!meta) {
        return;
      }

      const now = Date.now();
      const effectiveNow =
        meta.next_alarm_at !== null ? Math.max(now, meta.next_alarm_at) : now;

      if (meta.phase === "countdown") {
        const players = this.getPlayers();
        if (this.findAbandoned(players, effectiveNow)) {
          const connectedPlayer = players.find((p) => p.connected === 1);
          await this.finishMatch({
            reason: "forfeit",
            now,
            forcedWinnerId: connectedPlayer ? connectedPlayer.profile_id : null,
          });
          return;
        }

        if (meta.started_at !== null && effectiveNow >= meta.started_at) {
          const adjustedStartedAt = Math.min(meta.started_at, now);
          this.ctx.storage.sql.exec(
            `UPDATE room_meta
             SET phase = 'playing',
                 started_at = ?1,
                 last_activity_at = ?2
             WHERE id = 1`,
            adjustedStartedAt,
            now,
          );

          const updatedMeta = this.getRoomMeta()!;
          if (updatedMeta.game_type === "ttt") {
            if (!this.getTttStateRow()) {
              this.resetTttState();
            }
            this.broadcastTttState(now);
            await this.scheduleNextAlarm();
            return;
          }
          if (updatedMeta.game_type === "sudoku") {
            for (const ws of this.ctx.getWebSockets()) {
              const attachment =
                ws.deserializeAttachment() as SocketAttachment | null;
              if (!attachment?.profileId) continue;
              const player = players.find(
                (p) => p.profile_id === attachment.profileId,
              );
              if (!player) continue;
              this.sendSudokuState(ws, updatedMeta, player, now);
            }
            await this.scheduleNextAlarm();
            return;
          }
          for (const ws of this.ctx.getWebSockets()) {
            const attachment =
              ws.deserializeAttachment() as SocketAttachment | null;
            if (!attachment?.profileId) continue;
            const player = players.find(
              (p) => p.profile_id === attachment.profileId,
            );
            if (!player) continue;
            const q = this.buildQuestionPayload(
              updatedMeta,
              player.question_index,
            );
            if (q) {
              this.send(ws, {
                type: "question",
                question: q,
                serverTime: now,
              });
            }
          }

          await this.scheduleNextAlarm();
          return;
        }

        await this.scheduleNextAlarm();
        return;
      }

      if (meta.phase === "playing") {
        const players = this.getPlayers();
        if (this.findAbandoned(players, effectiveNow)) {
          const connectedPlayer = players.find((p) => p.connected === 1);
          await this.finishMatch({
            reason: "forfeit",
            now,
            forcedWinnerId: connectedPlayer ? connectedPlayer.profile_id : null,
          });
          return;
        }

        if (meta.ends_at !== null && effectiveNow >= meta.ends_at) {
          await this.finishMatch({
            reason: "timeout",
            now,
          });
          return;
        }

        await this.scheduleNextAlarm();
        return;
      }

      if (meta.phase === "finished") {
        if (effectiveNow >= meta.last_activity_at + FINISHED_CLEANUP_MS) {
          await this.cleanupRoomStorage("Match expired");
          return;
        }
        await this.scheduleNextAlarm();
        return;
      }

      if (meta.phase === "lobby") {
        if (effectiveNow >= meta.last_activity_at + LOBBY_IDLE_TIMEOUT_MS) {
          await this.cleanupRoomStorage("Lobby timed out due to inactivity");
          return;
        }
        await this.scheduleNextAlarm();
      }
    });
  }

  private async cleanupRoomStorage(closeReason: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, closeReason);
      } catch {
        // Ignore close errors
      }
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.schemaReady = false;
  }
}
