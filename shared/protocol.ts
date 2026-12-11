import type { UnblockBlock } from "./unblock";

export const GAME_TYPES = ["math", "tug", "quiz", "flags", "ttt", "sudoku", "unblock"] as const;
export type GameType = (typeof GAME_TYPES)[number];

export function isGameType(value: unknown): value is GameType {
  return typeof value === "string" && (GAME_TYPES as readonly string[]).includes(value);
}

// Emotes are the only in-duel chat: a fixed allowlist keeps the server from
// relaying arbitrary content and the UI from needing a text renderer.
export const EMOTE_ALLOWLIST = ["😂", "😱", "🔥", "👏", "😭", "💀"] as const;
export type Emote = (typeof EMOTE_ALLOWLIST)[number];

export function isEmote(value: unknown): value is Emote {
  return typeof value === "string" && (EMOTE_ALLOWLIST as readonly string[]).includes(value);
}
export type RoomPhase = "lobby" | "countdown" | "playing" | "finished";
export type PresenceStatus = "idle" | "in-lobby" | "in-game";
export type RematchState = "none" | "requested" | "declined";
export type MatchEndReason = "timeout" | "tug_win" | "quiz_complete" | "forfeit" | "ttt_complete" | "unblock_complete";

// Flags questions are always dealt from this fixed-size seeded pool: far more
// than anyone can answer in the mode duration, so neither player can run out
// of questions early (and both walk the identical sequence, each at their own
// pace). Math/tug use the same idea via generateQuestion(index, seed), which
// is effectively endless. Quiz keeps its configured (15–30) fixed count.
export const FLAG_QUESTION_COUNT = 100;

export const MODE_DURATION_MS: Record<GameType, number> = {
  math: 60_000,
  tug: 60_000,
  quiz: 180_000,
  flags: 180_000,
  ttt: 180_000,
  sudoku: 180_000,
  unblock: 180_000,
};

export interface TttSnapshot {
  board: Array<null | "X" | "O">;
  turnProfileId: string | null;
  round: number;
  roundsTotal: number;
  hostWins: number;
  guestWins: number;
  roundWinnerId: string | null;
  roundDraw: boolean;
  matchDecided: boolean;
  starterProfileId: string;
}

// One player's view of a sudoku duel: the board is per-player (each solves at
// their own pace), givens are the fixed clues. The client re-derives givens +
// solution locally from the room seed (shared/sudoku) for instant taps; the
// DuelRoom re-derives and stays authoritative for sync and match completion.
export interface SudokuState {
  puzzleIndex: number;
  givens: Array<number | null>;
  board: Array<number | null>;
  puzzlesTotal: number;
  completed: boolean;
}

// One player's view of an unblock duel: the board is per-player (each races
// the same seeded puzzle sequence at their own pace). Move counts are
// per-cell stepped; adjustedMoves (totalMoves + hint penalties) is the
// timeout tiebreak. The client re-derives puzzles locally from the room seed
// (shared/unblock) for instant drags/hints; the DuelRoom stays authoritative.
export interface UnblockState {
  puzzleIndex: number;
  blocks: UnblockBlock[];
  optimalMoves: number;
  puzzlesTotal: number;
  completed: boolean;
  puzzleMoves: number;
  totalMoves: number;
  adjustedMoves: number;
  hintsUsed: number;
}

export interface QuestionPayload {
  index: number;
  expression: string;
  options: Array<number | string>;
  // Client-authoritative scoring: the correct answer ships with the question
  // so the phone can mark right/wrong and advance instantly, with no server
  // round-trip. (Deliberately cheat-able: friendly-game tradeoff, chosen
  // over server latency.)
  correctAnswer: number | string;
  // The following question, pre-sent so answering can advance locally with
  // zero wait. Only quiz chains the full remaining list (the client cannot
  // derive AI questions); math/tug/flags embed at most one level because the
  // client derives its own next question from `seed` + its own index — the
  // same sequence the opponent walks, advanced only when *this* player
  // answers.
  nextQuestion?: QuestionPayload | null;
}

export interface DuelPlayerSnapshot {
  profileId: string;
  name: string;
  avatarColor: string;
  isHost: boolean;
  connected: boolean;
  score: number;
  streak: number;
  pullCount: number;
  questionsAnswered: number;
  questionIndex: number;
  rematchState: RematchState;
  // Unblock only: puzzles solved so far and tiebreak moves (kept current on
  // every action, unlike the questionsAnswered-versioned score fields).
  puzzlesSolved?: number;
  adjustedMoves?: number;
}

export interface FinalPlayerScore {
  profileId: string;
  name: string;
  avatarColor: string;
  isHost: boolean;
  score: number;
  pullCount: number;
  questionsAnswered: number;
  wins: number;
  losses: number;
  streakCount: number;
  streakDays: string;
  streakUpdated: boolean;
  // Ranked quick matches only: Elo change this match and the resulting rating.
  ratingDelta?: number;
  ratingAfter?: number;
}

export type DuelClientMessage =
  | {
      type: "join";
      gameType?: GameType;
      quizTopic?: string;
      questionCount?: number;
      tzOffsetMinutes?: number;
    }
  | {
      type: "config_update";
      gameType?: GameType;
      quizTopic?: string;
      questionCount?: number;
    }
  | {
      type: "start_game";
      gameType?: GameType;
      quizTopic?: string;
      questionCount?: number;
      tzOffsetMinutes?: number;
    }
  | {
      type: "answer";
      questionIndex: number;
      selectedOption: number | string;
      // No claimed totals: the DuelRoom recomputes correctness and score
      // from the question it already holds (shared/scoring.ts). The phone
      // still paints the result instantly from the shipped correctAnswer.
    }
  | {
      type: "ttt_move";
      cellIndex: number;
    }
  | {
      type: "ttt_next_round";
      round: number;
    }
  | {
      type: "sudoku_move";
      puzzleIndex: number;
      cellIndex: number;
      value: number;
    }
  | {
      type: "unblock_move";
      puzzleIndex: number;
      blockId: number;
      toX: number;
      toY: number;
    }
  | {
      type: "unblock_undo";
      puzzleIndex: number;
    }
  | {
      type: "unblock_restart";
      puzzleIndex: number;
    }
  | {
      type: "unblock_hint";
      puzzleIndex: number;
    }
  | {
      type: "rematch_request";
      tzOffsetMinutes?: number;
    }
  | {
      type: "rematch_decline";
    }
  | {
      type: "emote";
      emoji: string;
    }
  | {
      type: "leave_game";
    }
  | {
      type: "ping";
      clientTime?: number;
    };

export type DuelServerMessage =
  | {
      type: "room_state";
      roomId: string;
      phase: RoomPhase;
      gameType: GameType;
      // Lets math/tug clients generate future questions locally (endless
      // deterministic stream) instead of running out of embedded lookahead.
      seed: number;
      quizTopic: string;
      questionCount: number;
      rematchCount: number;
      isGenerating: boolean;
      startedAt: number | null;
      endsAt: number | null;
      serverTime: number;
      players: DuelPlayerSnapshot[];
      netRopePosition: number;
      currentQuestion: QuestionPayload | null;
      ttt?: TttSnapshot | null;
      winnerId?: string | null;
      tied?: boolean;
      reason?: MatchEndReason | null;
      finalScores?: Record<string, FinalPlayerScore>;
    }
  | {
      type: "player_presence";
      profileId: string;
      connected: boolean;
      disconnectedAt?: number | null;
      players: DuelPlayerSnapshot[];
      serverTime: number;
    }
  | {
      type: "config_updated";
      gameType: GameType;
      quizTopic: string;
      questionCount: number;
      serverTime: number;
    }
  | {
      type: "generating_quiz";
      isGenerating: boolean;
      topic?: string;
      questionCount?: number;
      serverTime: number;
    }
  | {
      type: "game_starting";
      gameType: GameType;
      seed: number;
      quizTopic: string;
      questionCount: number;
      rematchCount: number;
      startedAt: number;
      endsAt: number;
      // Question 0 (quiz: with the full remaining chain attached), sent with
      // game_starting — i.e. BEFORE the countdown ends — so both phones
      // already hold question 0 the moment the countdown flips to playing.
      // Nobody starts answering while the opponent is still loading.
      firstQuestion?: QuestionPayload | null;
      serverTime: number;
    }
  | {
      type: "question";
      question: QuestionPayload;
      serverTime: number;
    }
  | {
      type: "ttt_state";
      ttt: TttSnapshot;
      serverTime: number;
    }
  | ({
      type: "sudoku_state";
      serverTime: number;
    } & SudokuState)
  | ({
      type: "unblock_state";
      serverTime: number;
    } & UnblockState)
  | {
      type: "score_update";
      players: Array<{
        profileId: string;
        score: number;
        streak: number;
        pullCount: number;
        questionsAnswered: number;
        puzzlesSolved?: number;
        adjustedMoves?: number;
      }>;
      netRopePosition: number;
      serverTime: number;
    }
  | {
      type: "match_end";
      winnerId: string | null;
      tied: boolean;
      reason: MatchEndReason;
      finalScores: Record<string, FinalPlayerScore>;
      netRopePosition: number;
      rematchCount: number;
      serverTime: number;
    }
  | {
      type: "rematch_state";
      players: Array<{
        profileId: string;
        rematchState: RematchState;
      }>;
      serverTime: number;
    }
  | {
      type: "error";
      code: string;
      message: string;
      serverTime: number;
    }
  | {
      type: "emote";
      profileId: string;
      emoji: string;
      serverTime: number;
    }
  | {
      type: "pong";
      clientTime?: number;
      serverTime: number;
    };

export interface OnlinePlayerSummary {
  profileId: string;
  name: string;
  avatarColor: string;
  status: PresenceStatus;
  connectedAt: number;
}

export type PresenceClientMessage =
  | {
      type: "status_update";
      status: PresenceStatus;
    }
  | {
      type: "challenge_send";
      toProfileId: string;
      gameType: GameType;
    }
  | {
      type: "challenge_respond";
      challengeId: string;
      fromProfileId: string;
      accept: boolean;
      gameType: GameType;
    }
  | {
      type: "challenge_cancel";
      challengeId: string;
      toProfileId: string;
    }
  | {
      type: "quick_match_join";
      gameType: GameType;
    }
  | {
      type: "quick_match_cancel";
    }
  | {
      type: "ping";
      clientTime?: number;
    };

export type PresenceServerMessage =
  | {
      type: "presence_ready";
      profileId: string;
      players: OnlinePlayerSummary[];
      serverTime: number;
    }
  | {
      type: "online_roster";
      players: OnlinePlayerSummary[];
      serverTime: number;
    }
  | {
      type: "challenge_incoming";
      challengeId: string;
      fromProfileId: string;
      fromName: string;
      fromAvatarColor: string;
      gameType: GameType;
      serverTime: number;
    }
  | {
      type: "challenge_sent";
      challengeId: string;
      toProfileId: string;
      toName: string;
      toAvatarColor?: string;
      gameType: GameType;
      serverTime: number;
    }
  | {
      type: "challenge_accepted";
      challengeId: string;
      roomId: string;
      gameType: GameType;
      isHost: boolean;
      opponentId: string;
      opponentName: string;
      serverTime: number;
    }
  | {
      type: "challenge_declined";
      challengeId: string;
      byProfileId: string;
      byName?: string;
      serverTime: number;
    }
  | {
      type: "challenge_cancelled";
      challengeId: string;
      byProfileId: string;
      serverTime: number;
    }
  | {
      type: "quick_match_waiting";
      gameType: GameType;
      serverTime: number;
    }
  | {
      type: "quick_match_found";
      roomId: string;
      isHost: boolean;
      gameType: GameType;
      opponentId: string;
      opponentName: string;
      serverTime: number;
    }
  | {
      type: "quick_match_cancelled";
      serverTime: number;
    }
  | {
      type: "error";
      code: string;
      message: string;
      serverTime: number;
    }
  | {
      type: "pong";
      clientTime?: number;
      serverTime: number;
    };
