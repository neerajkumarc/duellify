export type GameType = "math" | "tug" | "quiz" | "flags" | "ttt";
export type RoomPhase = "lobby" | "countdown" | "playing" | "finished";
export type PresenceStatus = "idle" | "in-lobby" | "in-game";
export type RematchState = "none" | "requested" | "declined";
export type MatchEndReason = "timeout" | "tug_win" | "quiz_complete" | "forfeit" | "ttt_complete";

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
      // Client-claimed outcome (the phone decides correctness locally and
      // relays its totals). The server stores + broadcasts these claimed
      // values to the opponent without checking them.
      correct: boolean;
      score: number;
      streak: number;
      pullCount: number;
      questionsAnswered: number;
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
      type: "rematch_request";
      tzOffsetMinutes?: number;
    }
  | {
      type: "rematch_decline";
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
  | {
      type: "score_update";
      players: Array<{
        profileId: string;
        score: number;
        streak: number;
        pullCount: number;
        questionsAnswered: number;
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
      gameType: "math" | "tug";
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
      gameType: "math" | "tug";
      serverTime: number;
    }
  | {
      type: "quick_match_found";
      roomId: string;
      isHost: boolean;
      gameType: "math" | "tug";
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
