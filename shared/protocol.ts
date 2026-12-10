export type GameType = "math" | "tug" | "quiz" | "flags" | "ttt" | "pong";
export type RoomPhase = "lobby" | "countdown" | "playing" | "finished";
export type PresenceStatus = "idle" | "in-lobby" | "in-game";
export type RematchState = "none" | "requested" | "declined";
export type MatchEndReason = "timeout" | "tug_win" | "quiz_complete" | "forfeit" | "ttt_complete" | "pong_win";

export const MODE_DURATION_MS: Record<GameType, number> = {
  math: 60_000,
  tug: 60_000,
  quiz: 180_000,
  flags: 180_000,
  ttt: 180_000,
  pong: 180_000,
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
      type: "pong_move";
      paddleX: number;
    }
  | {
      type: "pong_ball";
      ball: { x: number; y: number; vx: number; vy: number };
      seq: number;
    }
  | {
      type: "pong_goal";
      scorerProfileId: string;
      goalSeq: number;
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
      quizTopic: string;
      questionCount: number;
      rematchCount: number;
      startedAt: number;
      endsAt: number;
      serverTime: number;
    }
  | {
      type: "question";
      question: QuestionPayload;
      serverTime: number;
    }
  | {
      type: "answer_result";
      questionIndex: number;
      correct: boolean;
      correctAnswer: number | string;
      scoreDelta: number;
      score: number;
      streak: number;
      pullCount: number;
      questionsAnswered: number;
      serverTime: number;
    }
  | {
      type: "ttt_state";
      ttt: TttSnapshot;
      serverTime: number;
    }
  | {
      type: "pong_paddle";
      profileId: string;
      paddleX: number;
      serverTime: number;
    }
  | {
      type: "pong_ball";
      ball: { x: number; y: number; vx: number; vy: number };
      seq: number;
      serverTime: number;
    }
  | {
      type: "pong_score";
      scores: Record<string, number>;
      goalSeq: number;
      scorerProfileId: string;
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
