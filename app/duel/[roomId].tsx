import { useEffect, useState, useCallback, useRef } from "react";
import { View, Text, StyleSheet, Modal, ScrollView, ActivityIndicator, TouchableOpacity } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Animated, {
    FadeInUp,
    FadeOut,
    ZoomIn,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
    withSequence,
} from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { getStoredSession } from "@/lib/api";
import {
    DuelRoomClient,
    getSharedPresenceClient,
    MODE_DURATION_MS,
    type DuelPlayerSnapshot,
    type DuelServerMessage,
    type FinalPlayerScore,
    type GameType,
    type MatchEndReason,
    type QuestionPayload,
    type RematchState,
    type RoomPhase,
    type TttSnapshot,
} from "@/lib/realtime";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { CTAButton, AnswerButton } from "../../components/ui/Button";
import { PongCourt } from "../../components/game/PongCourt";
import {
    createServe,
    stepBall,
    clampPaddleX,
    COURT_W,
    COURT_H,
    type BallState,
    type PongSide,
} from "../../shared/pong";
import { getWinningLine } from "../../shared/tictactoe";

const TUG_WIN_THRESHOLD = 5;

function parseGameType(raw?: string): GameType {
    if (raw === "tug" || raw === "quiz" || raw === "math" || raw === "flags" || raw === "pong" || raw === "ttt") {
        return raw;
    }
    return "math";
}

function matchesOption(a: number | string | null, b: number | string | null): boolean {
    if (a === null || b === null) return false;
    return a === b || String(a) === String(b);
}

interface MatchResultState {
    winnerId: string | null;
    tied: boolean;
    reason: MatchEndReason;
    finalScores: Record<string, FinalPlayerScore>;
}

export default function DuelScreen() {
    const {
        roomId,
        name: paramName,
        startedAt: paramStartedAt,
        endsAt: paramEndsAt,
        gameType: paramGameType,
        isHost: paramIsHost,
        questionCount: paramQuestionCount,
        quizTopic: paramQuizTopic,
    } = useLocalSearchParams<{
        roomId: string;
        name?: string;
        startedAt?: string;
        endsAt?: string;
        gameType?: string;
        isHost?: string;
        questionCount?: string;
        quizTopic?: string;
    }>();
    const router = useRouter();

    const normalizedRoomId = (roomId || "").trim().toUpperCase();
    const initialGameType = parseGameType(paramGameType);
    const initialStartedAt = paramStartedAt ? Number(paramStartedAt) : null;
    const initialEndsAt = paramEndsAt
        ? Number(paramEndsAt)
        : initialStartedAt
          ? initialStartedAt + MODE_DURATION_MS[initialGameType]
          : null;

    // Session
    const [authToken, setAuthToken] = useState<string | null>(null);
    const [profileId, setProfileId] = useState<string | null>(null);
    const [displayName, setDisplayName] = useState<string>(paramName || "Player");
    const [isSessionLoading, setIsSessionLoading] = useState(true);

    // Room & Game configuration
    const [activeGameType, setActiveGameType] = useState<GameType>(initialGameType);
    const [quizTopic, setQuizTopic] = useState<string>(paramQuizTopic || "General Knowledge");
    const [totalQuestions, setTotalQuestions] = useState<number>(
        Number(paramQuestionCount) ||
        (initialGameType === "quiz" || initialGameType === "flags" ? 15 : 999)
    );

    // Timing & Phase
    const [startTimeState, setStartTimeState] = useState<number | null>(initialStartedAt);
    const [endsAtState, setEndsAtState] = useState<number | null>(initialEndsAt);
    const [phase, setPhase] = useState<RoomPhase>(() => {
        if (initialStartedAt && initialStartedAt <= Date.now()) {
            return "playing";
        }
        return "countdown";
    });
    const [countdownValue, setCountdownValue] = useState<number>(3);
    const [timeLeft, setTimeLeft] = useState<number>(
        Math.round(MODE_DURATION_MS[initialGameType] / 1000)
    );
    // Tick runs at 10Hz for timely phase transitions, but the displayed
    // values are whole seconds — only setState when the second changes,
    // so the 2k-line duel screen doesn't re-render 10x/second.
    const countdownValueRef = useRef<number>(3);
    const timeLeftRef = useRef<number>(Math.round(MODE_DURATION_MS[initialGameType] / 1000));

    // Local Player State
    const [questionIndex, setQuestionIndex] = useState<number>(0);
    const [score, setScore] = useState<number>(0);
    const [questionsAnswered, setQuestionsAnswered] = useState<number>(0);
    const [pullCount, setPullCount] = useState<number>(0);
    const [selectedOption, setSelectedOption] = useState<number | string | null>(null);
    const [correctOption, setCorrectOption] = useState<number | string | null>(null);
    const [currentQuestion, setCurrentQuestion] = useState<QuestionPayload | null>(null);
    const [tttSnapshot, setTttSnapshot] = useState<TttSnapshot | null>(null);
    const [tttPendingCell, setTttPendingCell] = useState<number | null>(null);

    // Opponent & Rematch State
    const [opponent, setOpponent] = useState<DuelPlayerSnapshot | null>(null);
    const [lastOpponentName, setLastOpponentName] = useState<string | null>(null);
    const [lastOpponentScore, setLastOpponentScore] = useState<number | null>(null);
    const [lastOpponentPullCount, setLastOpponentPullCount] = useState<number | null>(null);
    const [myRematchState, setMyRematchState] = useState<RematchState>("none");
    const [oppRematchState, setOppRematchState] = useState<RematchState>("none");
    const [isGeneratingRematch, setIsGeneratingRematch] = useState<boolean>(false);
    const [matchResult, setMatchResult] = useState<MatchResultState | null>(null);
    const [roomError, setRoomError] = useState<string | null>(null);
    const [showLeaveConfirm, setShowLeaveConfirm] = useState<boolean>(false);

    // Refs for WebSocket handlers & timers
    const clientRef = useRef<DuelRoomClient | null>(null);
    const profileIdRef = useRef<string | null>(null);
    const phaseRef = useRef<RoomPhase>(phase);
    const activeGameTypeRef = useRef<GameType>(activeGameType);
    const revealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingQuestionRef = useRef<QuestionPayload | null>(null);
    const tttNextRoundSentRef = useRef<string | null>(null);

    profileIdRef.current = profileId;
    phaseRef.current = phase;
    activeGameTypeRef.current = activeGameType;

    // Animations
    const scorePopScale = useSharedValue(1);
    const ropePositionShared = useSharedValue(0);

    // --- Pong state (host-authoritative; see shared/pong.ts) ---
    const [pongIsHost, setPongIsHost] = useState<boolean>(paramIsHost === "true");
    const pongIsHostRef = useRef<boolean>(paramIsHost === "true");
    const pongBallX = useSharedValue(COURT_W / 2);
    const pongBallY = useSharedValue(COURT_H / 2);
    const pongTopPaddleX = useSharedValue(COURT_W / 2);
    const pongBottomPaddleX = useSharedValue(COURT_W / 2);
    const pongBallRef = useRef<BallState>(createServe("bottom"));
    const pongBallSeqRef = useRef<number>(0);
    const pongGoalSeqRef = useRef<number>(0);
    const pongMyPaddleRef = useRef<number>(COURT_W / 2);
    const pongOppPaddleRef = useRef<number>(COURT_W / 2);
    const pongLastMoveSendRef = useRef<number>(0);
    const pongLastSentPaddleRef = useRef<number | null>(null);
    const pongPauseUntilRef = useRef<number>(0);
    const pongNextServeTowardRef = useRef<PongSide>("bottom");
    const pongOpponentIdRef = useRef<string | null>(null);

    const pongMySide: PongSide = pongIsHost ? "top" : "bottom";

    const resetPongSim = useCallback(
        (toward: PongSide = "bottom") => {
            pongBallRef.current = createServe(toward);
            pongBallSeqRef.current = 0;
            pongPauseUntilRef.current = 0;
            pongNextServeTowardRef.current = toward;
            pongMyPaddleRef.current = COURT_W / 2;
            pongLastSentPaddleRef.current = null;
            pongOppPaddleRef.current = COURT_W / 2;
            pongBallX.value = COURT_W / 2;
            pongBallY.value = COURT_H / 2;
            pongTopPaddleX.value = COURT_W / 2;
            pongBottomPaddleX.value = COURT_W / 2;
        },
        [pongBallX, pongBallY, pongTopPaddleX, pongBottomPaddleX]
    );

    const handlePongPaddleMove = useCallback(
        (canonicalX: number) => {
            const clamped = clampPaddleX(canonicalX);
            pongMyPaddleRef.current = clamped;
            if (pongIsHostRef.current) {
                pongTopPaddleX.value = clamped;
            } else {
                pongBottomPaddleX.value = clamped;
            }
            const now = Date.now();
            // Skip no-op sends (stationary paddle): each WS message costs
            // relay requests against the Cloudflare free-plan quota.
            if (
                clamped !== pongLastSentPaddleRef.current &&
                now - pongLastMoveSendRef.current >= 33
            ) {
                pongLastMoveSendRef.current = now;
                pongLastSentPaddleRef.current = clamped;
                clientRef.current?.pongMove(clamped);
            }
        },
        [pongTopPaddleX, pongBottomPaddleX]
    );

    // 1. Load stored session
    useEffect(() => {
        let cancelled = false;

        const loadSession = async () => {
            try {
                const session = await getStoredSession();
                if (cancelled) return;

                if (session.authToken && session.profileId && normalizedRoomId) {
                    setAuthToken(session.authToken);
                    setProfileId(session.profileId);
                    profileIdRef.current = session.profileId;
                    if (!paramName && session.userName) {
                        setDisplayName(session.userName);
                    }
                } else {
                    router.replace({
                        pathname: "/",
                        params: { redirectRoomId: normalizedRoomId || roomId, gameType: paramGameType },
                    });
                }
            } catch {
                if (!cancelled) {
                    router.replace({
                        pathname: "/",
                        params: { redirectRoomId: normalizedRoomId || roomId, gameType: paramGameType },
                    });
                }
            } finally {
                if (!cancelled) {
                    setIsSessionLoading(false);
                }
            }
        };

        loadSession();

        return () => {
            cancelled = true;
        };
    }, [normalizedRoomId, roomId, paramGameType, paramName, router]);

    // 2. Connect PresenceClient ("in-game") and DuelRoomClient
    useEffect(() => {
        if (!authToken || !profileId || !normalizedRoomId) return;

        const presence = getSharedPresenceClient();
        void presence.connect(authToken);
        presence.setStatus("in-game");

        const client = new DuelRoomClient(normalizedRoomId, { gameType: initialGameType });
        clientRef.current = client;

        const clearRevealState = () => {
            if (revealTimeoutRef.current !== null) {
                clearTimeout(revealTimeoutRef.current);
                revealTimeoutRef.current = null;
            }
            pendingQuestionRef.current = null;
        };

        const applyQuestion = (q: QuestionPayload) => {
            setCurrentQuestion(q);
            setQuestionIndex(q.index);
            setSelectedOption(null);
            setCorrectOption(null);
        };

        const unsubscribe = client.subscribe((msg: DuelServerMessage) => {
            const myId = profileIdRef.current;

            switch (msg.type) {
                case "room_state": {
                    setActiveGameType(msg.gameType);
                    activeGameTypeRef.current = msg.gameType;
                    setQuizTopic(msg.quizTopic || "General Knowledge");
                    setTotalQuestions(
                        msg.gameType === "quiz" || msg.gameType === "flags" ? msg.questionCount || 15 : 999
                    );
                    setIsGeneratingRematch(msg.isGenerating);

                    if (msg.startedAt !== null) {
                        setStartTimeState(msg.startedAt);
                    }
                    if (msg.endsAt !== null) {
                        setEndsAtState(msg.endsAt);
                        setTimeLeft(client.getRemainingSeconds(msg.endsAt));
                    }

                    const me = msg.players.find((p) => p.profileId === myId);
                    const opp = msg.players.find((p) => p.profileId !== myId) ?? null;

                    if (me) {
                        setDisplayName(me.name);
                        setScore(me.score);
                        setPullCount(me.pullCount);
                        setQuestionsAnswered(me.questionsAnswered);
                        setQuestionIndex(me.questionIndex);
                        setMyRematchState(me.rematchState);
                        // Server snapshot is authoritative for pong side/host sim.
                        pongIsHostRef.current = me.isHost;
                        setPongIsHost(me.isHost);
                    }
                    pongOpponentIdRef.current = opp?.profileId ?? null;

                    setOpponent(opp);
                    if (opp) {
                        setLastOpponentName(opp.name);
                        setLastOpponentScore(opp.score);
                        setLastOpponentPullCount(opp.pullCount);
                        setOppRematchState(opp.rematchState);
                    } else {
                        setOppRematchState("none");
                    }

                    if (msg.currentQuestion) {
                        if (revealTimeoutRef.current !== null) {
                            pendingQuestionRef.current = msg.currentQuestion;
                        } else {
                            applyQuestion(msg.currentQuestion);
                        }
                    }

                    if (msg.ttt) {
                        setTttSnapshot(msg.ttt);
                        setTttPendingCell(null);
                    }

                    if (msg.phase === "finished") {
                        clearRevealState();
                        setMatchResult({
                            winnerId: msg.winnerId ?? null,
                            tied: Boolean(msg.tied),
                            reason: msg.reason ?? "timeout",
                            finalScores: msg.finalScores ?? {},
                        });
                        setPhase("finished");
                    } else if (msg.phase === "countdown") {
                        if (msg.startedAt !== null) {
                            const rem = client.getRemainingSeconds(msg.startedAt);
                            setCountdownValue(Math.max(1, rem));
                        }
                        setPhase("countdown");
                    } else if (msg.phase === "playing") {
                        setPhase("playing");
                    }
                    break;
                }

                case "player_presence": {
                    const me = msg.players.find((p) => p.profileId === myId);
                    const opp = msg.players.find((p) => p.profileId !== myId) ?? null;

                    if (me) {
                        setMyRematchState(me.rematchState);
                    }
                    setOpponent(opp);
                    if (opp) {
                        setLastOpponentName(opp.name);
                        setLastOpponentScore(opp.score);
                        setLastOpponentPullCount(opp.pullCount);
                        setOppRematchState(opp.rematchState);
                    }
                    break;
                }

                case "generating_quiz": {
                    setIsGeneratingRematch(msg.isGenerating);
                    if (msg.topic) {
                        setQuizTopic(msg.topic);
                    }
                    break;
                }

                case "game_starting": {
                    clearRevealState();
                    setIsGeneratingRematch(false);
                    setActiveGameType(msg.gameType);
                    activeGameTypeRef.current = msg.gameType;
                    setQuizTopic(msg.quizTopic || "General Knowledge");
                    setTotalQuestions(
                        msg.gameType === "quiz" || msg.gameType === "flags" ? msg.questionCount || 15 : 999
                    );

                    setStartTimeState(msg.startedAt);
                    setEndsAtState(msg.endsAt);
                    setCountdownValue(Math.max(1, client.getRemainingSeconds(msg.startedAt)));
                    setTimeLeft(Math.max(1, Math.ceil((msg.endsAt - msg.startedAt) / 1000)));

                    setQuestionIndex(0);
                    setScore(0);
                    setQuestionsAnswered(0);
                    setPullCount(0);
                    setSelectedOption(null);
                    setCorrectOption(null);
                    setCurrentQuestion(null);
                    setTttSnapshot(null);
                    setTttPendingCell(null);
                    tttNextRoundSentRef.current = null;
                    setMatchResult(null);
                    setMyRematchState("none");
                    setOppRematchState("none");
                    setLastOpponentScore(0);
                    setLastOpponentPullCount(0);
                    setOpponent((prev) =>
                        prev
                            ? {
                                  ...prev,
                                  score: 0,
                                  streak: 0,
                                  pullCount: 0,
                                  questionsAnswered: 0,
                                  questionIndex: 0,
                                  rematchState: "none",
                              }
                            : null
                    );
                    setPhase("countdown");
                    if (msg.gameType === "pong") {
                        pongGoalSeqRef.current = 0;
                        resetPongSim("bottom");
                    }
                    break;
                }

                case "question": {
                    if (phaseRef.current === "countdown") {
                        setPhase("playing");
                    }
                    if (revealTimeoutRef.current !== null) {
                        pendingQuestionRef.current = msg.question;
                    } else {
                        applyQuestion(msg.question);
                    }
                    break;
                }

                case "answer_result": {
                    setCorrectOption(msg.correctAnswer);
                    setScore(msg.score);
                    setPullCount(msg.pullCount);
                    setQuestionsAnswered(msg.questionsAnswered);

                    if (msg.correct) {
                        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                        scorePopScale.value = withSequence(
                            withTiming(1.2, { duration: 150 }),
                            withTiming(1, { duration: 150 })
                        );
                    } else {
                        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                    }

                    if (revealTimeoutRef.current !== null) {
                        clearTimeout(revealTimeoutRef.current);
                    }

                    revealTimeoutRef.current = setTimeout(() => {
                        revealTimeoutRef.current = null;
                        setSelectedOption(null);
                        setCorrectOption(null);

                        if (pendingQuestionRef.current) {
                            const nextQ = pendingQuestionRef.current;
                            pendingQuestionRef.current = null;
                            applyQuestion(nextQ);
                        } else {
                            setCurrentQuestion(null);
                        }
                    }, 250);
                    break;
                }

                case "ttt_state": {
                    setTttSnapshot(msg.ttt);
                    setTttPendingCell(null);
                    if (phaseRef.current === "countdown") {
                        setPhase("playing");
                    }
                    break;
                }

                case "score_update": {
                    for (const p of msg.players) {
                        if (p.profileId === myId) {
                            setScore(p.score);
                            setPullCount(p.pullCount);
                            setQuestionsAnswered(p.questionsAnswered);
                        } else {
                            setLastOpponentScore(p.score);
                            setLastOpponentPullCount(p.pullCount);
                            setOpponent((prev) =>
                                prev
                                    ? {
                                          ...prev,
                                          score: p.score,
                                          streak: p.streak,
                                          pullCount: p.pullCount,
                                          questionsAnswered: p.questionsAnswered,
                                      }
                                    : prev
                            );
                        }
                    }
                    break;
                }

                case "pong_paddle": {
                    if (msg.profileId === myId) break;
                    const paddleX = clampPaddleX(msg.paddleX);
                    pongOppPaddleRef.current = paddleX;
                    if (pongIsHostRef.current) {
                        pongBottomPaddleX.value = paddleX;
                    } else {
                        pongTopPaddleX.value = paddleX;
                    }
                    break;
                }

                case "pong_ball": {
                    // Host simulates locally; the server excludes the sender,
                    // but guard anyway so an echo can never fight the sim.
                    if (pongIsHostRef.current) break;
                    pongBallRef.current = { ...msg.ball };
                    pongBallX.value = msg.ball.x;
                    pongBallY.value = msg.ball.y;
                    break;
                }

                case "pong_score": {
                    // Authoritative goal tally — adopt server seq/scores verbatim
                    // (also the resync path when the host's goalSeq diverged).
                    pongGoalSeqRef.current = msg.goalSeq;
                    for (const [pid, pts] of Object.entries(msg.scores)) {
                        if (pid === myId) {
                            setScore(pts);
                        } else {
                            setLastOpponentScore(pts);
                            setOpponent((prev) => (prev ? { ...prev, score: pts } : prev));
                        }
                    }
                    break;
                }

                case "match_end": {
                    clearRevealState();
                    setMatchResult({
                        winnerId: msg.winnerId,
                        tied: msg.tied,
                        reason: msg.reason,
                        finalScores: msg.finalScores,
                    });

                    if (myId && msg.finalScores[myId]) {
                        const myFinal = msg.finalScores[myId];
                        setScore(myFinal.score);
                        setPullCount(myFinal.pullCount);
                        setQuestionsAnswered(myFinal.questionsAnswered);
                        if (myFinal.streakUpdated) {
                            AsyncStorage.setItem("triggerStreakCelebration", "true").catch((err) => {
                                console.error("Failed to set streak celebration flag", err);
                            });
                        }
                    }

                    const oppFinal = Object.values(msg.finalScores).find(
                        (p) => p.profileId !== myId
                    );
                    if (oppFinal) {
                        setLastOpponentName(oppFinal.name);
                        setLastOpponentScore(oppFinal.score);
                        setLastOpponentPullCount(oppFinal.pullCount);
                    }

                    if (activeGameTypeRef.current === "tug") {
                        if (!msg.tied && msg.winnerId === myId) {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                        } else if (!msg.tied) {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                        }
                    }

                    setPhase("finished");
                    break;
                }

                case "rematch_state": {
                    for (const p of msg.players) {
                        if (p.profileId === myId) {
                            setMyRematchState(p.rematchState);
                        } else {
                            setOppRematchState(p.rematchState);
                            setOpponent((prev) =>
                                prev ? { ...prev, rematchState: p.rematchState } : prev
                            );
                        }
                    }
                    break;
                }

                case "error": {
                    setIsGeneratingRematch(false);
                    if (
                        msg.code === "STALE_QUESTION" ||
                        msg.code === "INVALID_QUESTION_INDEX" ||
                        msg.code === "TIME_EXPIRED" ||
                        msg.code === "QUIZ_ALREADY_FINISHED" ||
                        msg.code === "NOT_YOUR_TURN" ||
                        msg.code === "CELL_OCCUPIED" ||
                        msg.code === "ROUND_OVER" ||
                        msg.code === "INVALID_CELL" ||
                        msg.code === "MATCH_NOT_STARTED"
                    ) {
                        setSelectedOption(null);
                        setCorrectOption(null);
                        setTttPendingCell(null);
                    } else if (msg.code === "UNAUTHORIZED") {
                        router.replace("/");
                    } else if (msg.code === "ROOM_FULL") {
                        setRoomError(msg.message || "This room is already full.");
                    } else {
                        alert(msg.message || "An error occurred in the duel room.");
                    }
                    break;
                }
            }
        });

        void client.connect(authToken);
        client.join({
            gameType: initialGameType,
            quizTopic: initialGameType === "quiz" ? paramQuizTopic : undefined,
            questionCount:
                (initialGameType === "quiz" || initialGameType === "flags" || initialGameType === "ttt") && paramQuestionCount
                    ? Number(paramQuestionCount)
                    : undefined,
        });

        return () => {
            clearRevealState();
            unsubscribe();
            client.disconnect();
            if (clientRef.current === client) {
                clientRef.current = null;
            }
            presence.setStatus("idle");
        };
    }, [
        authToken,
        profileId,
        normalizedRoomId,
        initialGameType,
        paramQuizTopic,
        paramQuestionCount,
        paramIsHost,
        scorePopScale,
        router,
    ]);

    // 3. Countdown & match timers (clock-skew compensated via client.getRemainingSeconds)
    useEffect(() => {
        const target =
            phase === "countdown" ? startTimeState : phase === "playing" ? endsAtState : null;
        if (!target) return;

        const tick = () => {
            const remaining = clientRef.current
                ? clientRef.current.getRemainingSeconds(target)
                : Math.max(0, Math.ceil((target - Date.now()) / 1000));

            if (phase === "countdown") {
                if (remaining <= 0) {
                    setPhase("playing");
                } else if (remaining !== countdownValueRef.current) {
                    countdownValueRef.current = remaining;
                    setCountdownValue(remaining);
                }
            } else if (remaining !== timeLeftRef.current) {
                timeLeftRef.current = remaining;
                setTimeLeft(remaining);
            }
        };

        tick();
        const interval = setInterval(tick, 100);
        return () => clearInterval(interval);
    }, [phase, startTimeState, endsAtState]);

    // Tug of War net rope position from local player's perspective
    const opponentPullCount = opponent?.pullCount ?? lastOpponentPullCount ?? 0;
    const netRopePosition = pullCount - opponentPullCount;

    useEffect(() => {
        if (activeGameType === "tug") {
            ropePositionShared.value = withTiming(netRopePosition, { duration: 400 });
        }
    }, [netRopePosition, activeGameType, ropePositionShared]);

    const animatedRopeStyle = useAnimatedStyle(() => {
        const leftOffset = 50 - (ropePositionShared.value / 5) * 35;
        return {
            left: `${leftOffset}%`,
        };
    });

    // Announce my starting paddle position once play begins (both sides).
    useEffect(() => {
        if (activeGameType !== "pong" || phase !== "playing") return;
        clientRef.current?.pongMove(pongMyPaddleRef.current);
    }, [activeGameType, phase]);

    // --- Pong host simulation (host is top, guest is bottom) ---
    // Runs only while playing as the host. Ball/paddle positions live in
    // refs + Reanimated shared values (no 60fps setState). Scores are NEVER
    // updated locally here — server pong_score is the only source of truth.
    useEffect(() => {
        if (activeGameType !== "pong" || phase !== "playing" || !pongIsHost) return;

        let raf = 0;
        let lastTs = 0;
        let lastBroadcastAt = 0;

        const broadcastBall = (force = false) => {
            const now = Date.now();
            if (!force && now - lastBroadcastAt < 33) return;
            lastBroadcastAt = now;
            pongBallSeqRef.current += 1;
            clientRef.current?.pongBall({ ...pongBallRef.current }, pongBallSeqRef.current);
        };

        const loop = (ts: number) => {
            raf = requestAnimationFrame(loop);
            if (lastTs === 0) lastTs = ts;
            const dtMs = Math.min(ts - lastTs, 50);
            lastTs = ts;

            // Goal pause: hold a stationary center ball, then re-serve toward
            // the player who just conceded. The forced broadcast at goal time
            // already told the guest; re-sending the same stationary ball
            // every 33ms for 700ms just burns relay quota.
            if (Date.now() < pongPauseUntilRef.current) {
                return;
            }
            if (pongPauseUntilRef.current !== 0) {
                pongPauseUntilRef.current = 0;
                pongBallRef.current = createServe(pongNextServeTowardRef.current);
            }

            const result = stepBall(
                pongBallRef.current,
                dtMs / 1000,
                pongMyPaddleRef.current,
                pongOppPaddleRef.current
            );

            if (result.goal) {
                const conceder = result.goal;
                const scorerSide: PongSide = conceder === "top" ? "bottom" : "top";
                const scorerProfileId =
                    scorerSide === "top" ? profileIdRef.current : pongOpponentIdRef.current;
                if (scorerProfileId) {
                    const nextSeq = pongGoalSeqRef.current + 1;
                    pongGoalSeqRef.current = nextSeq;
                    clientRef.current?.pongGoal(scorerProfileId, nextSeq);
                }
                pongNextServeTowardRef.current = conceder;
                pongPauseUntilRef.current = Date.now() + 700;
                pongBallRef.current = { x: COURT_W / 2, y: COURT_H / 2, vx: 0, vy: 0 };
                pongBallX.value = COURT_W / 2;
                pongBallY.value = COURT_H / 2;
                broadcastBall(true);
                return;
            }

            pongBallRef.current = result.ball;
            pongBallX.value = result.ball.x;
            pongBallY.value = result.ball.y;
            broadcastBall();
        };

        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [activeGameType, phase, pongIsHost, pongBallX, pongBallY]);

    const handleAnswer = useCallback(
        (selectedAnswer: number | string) => {
            if (phase !== "playing") return;
            if (timeLeft <= 0) return;
            if (selectedOption !== null) return;
            if (!currentQuestion || !clientRef.current) return;

            setSelectedOption(selectedAnswer);
            clientRef.current.submitAnswer(currentQuestion.index, selectedAnswer);
        },
        [phase, timeLeft, selectedOption, currentQuestion]
    );

    const handleTttCellPress = useCallback(
        (cellIndex: number) => {
            if (activeGameType !== "ttt" || phase !== "playing") return;
            if (!tttSnapshot || !clientRef.current || !profileId) return;
            if (tttPendingCell !== null) return;
            if (tttSnapshot.roundWinnerId !== null || tttSnapshot.roundDraw) return;
            if (tttSnapshot.turnProfileId !== profileId) return;
            if (tttSnapshot.board[cellIndex] !== null) return;
            // No optimistic paint: pending only disables further taps until
            // the server's ttt_state confirms the move (or an error clears it).
            setTttPendingCell(cellIndex);
            clientRef.current.tttMove(cellIndex);
        },
        [activeGameType, phase, tttSnapshot, tttPendingCell, profileId]
    );

    // After a round is decided (and the match is not), advance to the next
    // round locally after a beat so players can see the winning board. Both
    // clients may send this; the server treats duplicates as no-ops.
    useEffect(() => {
        if (activeGameType !== "ttt" || phase !== "playing" || !tttSnapshot) return;
        if (tttSnapshot.matchDecided) return;
        if (tttSnapshot.roundWinnerId === null && !tttSnapshot.roundDraw) return;
        const sentKey = `${normalizedRoomId}:${tttSnapshot.round}`;
        if (tttNextRoundSentRef.current === sentKey) return;
        const timer = setTimeout(() => {
            tttNextRoundSentRef.current = sentKey;
            clientRef.current?.tttNextRound(tttSnapshot.round);
        }, 1600);
        return () => clearTimeout(timer);
    }, [activeGameType, phase, tttSnapshot, normalizedRoomId]);

    const handleRequestRematch = () => {
        clientRef.current?.requestRematch();
    };

    const handleDeclineRematch = () => {
        clientRef.current?.declineRematch();
    };

    const handleLeaveMatch = () => {
        clientRef.current?.leaveGame();
        setShowLeaveConfirm(false);
        router.replace("/");
    };

    const leaveConfirmModal = (
        <Modal
            visible={showLeaveConfirm}
            transparent={true}
            animationType="fade"
            onRequestClose={() => setShowLeaveConfirm(false)}
        >
            <View style={styles.challengeModalContainer}>
                <View style={styles.challengeCard}>
                    <Text style={styles.challengeIcon}>🚪</Text>
                    <Text style={styles.challengeTitle}>LEAVE MATCH?</Text>
                    <Text style={styles.challengeMsg}>
                        Leave this match? Your opponent wins by forfeit.
                    </Text>
                    <View style={{ gap: spacing.sm, width: "100%" }}>
                        <CTAButton label="🚪 LEAVE" color="wrong" onPress={handleLeaveMatch} />
                        <CTAButton
                            label="STAY"
                            color="white"
                            onPress={() => setShowLeaveConfirm(false)}
                        />
                    </View>
                </View>
            </View>
        </Modal>
    );

    // Quiet top-left pill (like a back button) — deliberately not a big red
    // CTA in the middle of the play area, so it never draws attention/blinks
    // "leave" at the player mid-match.
    const leavePill = (
        <TouchableOpacity
            onPress={() => setShowLeaveConfirm(true)}
            activeOpacity={0.8}
            style={styles.leavePill}
            accessibilityLabel="Leave match"
        >
            <Text style={styles.leavePillText}>🚪 LEAVE</Text>
        </TouchableOpacity>
    );

    const scoreStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scorePopScale.value }],
    }));

    const zoomInEntering300 =
        typeof ZoomIn !== "undefined" && ZoomIn ? ZoomIn.duration(300) : FadeInUp.duration(300);

    if (isSessionLoading) {
        return <View style={{ flex: 1, backgroundColor: colors.bgBlack }} />;
    }

    if (roomError) {
        return (
            <View
                style={{
                    flex: 1,
                    backgroundColor: colors.bgBlack,
                    justifyContent: "center",
                    alignItems: "center",
                    padding: spacing.xl,
                    gap: spacing.lg,
                }}
            >
                <View style={[styles.declinedStateContainer, { width: "100%", maxWidth: 340, paddingHorizontal: spacing.md }]}>
                    <Text style={[styles.declinedStateText, { textAlign: "center" }]}>{roomError}</Text>
                </View>
                <View style={{ width: "100%", maxWidth: 340 }}>
                    <CTAButton label="QUIT TO LOBBY" color="white" onPress={() => router.replace("/")} />
                </View>
            </View>
        );
    }

    if (isGeneratingRematch) {
        return (
            <View
                style={{
                    flex: 1,
                    backgroundColor: colors.bgBlack,
                    justifyContent: "center",
                    alignItems: "center",
                    padding: spacing.xl,
                }}
            >
                <ActivityIndicator size="large" color={colors.blue} />
                <Text
                    style={{
                        fontFamily: "Anton_400Regular",
                        color: colors.blue,
                        fontSize: 28,
                        marginTop: 24,
                        textAlign: "center",
                    }}
                >
                    GENERATING REMATCH... 🧠
                </Text>
                <Text
                    style={{
                        fontFamily: "Anton_400Regular",
                        color: colors.white,
                        fontSize: 18,
                        marginTop: 12,
                        textAlign: "center",
                    }}
                >
                    {activeGameType === "flags"
                        ? "Preparing flag questions... 🌍"
                        : `Fetching new questions for "${quizTopic}"`}
                </Text>
            </View>
        );
    }

    // ── COUNTDOWN SCREEN ──
    if (phase === "countdown") {
        return (
            <View
                style={{
                    flex: 1,
                    backgroundColor: colors.bgBlack,
                    justifyContent: "center",
                    alignItems: "center",
                }}
            >
                <Animated.View
                    key={countdownValue}
                    entering={zoomInEntering300}
                    exiting={FadeOut.duration(200)}
                >
                    <Text
                        style={{
                            fontSize: 160,
                            fontFamily: "Anton_400Regular",
                            color: colors.green,
                            textAlign: "center",
                        }}
                    >
                        {countdownValue}
                    </Text>
                </Animated.View>
                <Text
                    style={{
                        color: colors.white,
                        fontSize: 32,
                        fontFamily: "Anton_400Regular",
                        marginTop: 16,
                        textTransform: "uppercase",
                        letterSpacing: 4,
                    }}
                >
                    GET READY
                </Text>
                <View
                    style={{
                        position: "absolute",
                        top: spacing.xl,
                        left: layout.screenPaddingH,
                        zIndex: 10,
                    }}
                >
                    {leavePill}
                </View>
                {leaveConfirmModal}
            </View>
        );
    }

    // ── FINISHED SCREEN ──
    if (phase === "finished") {
        const oppScoreVal = lastOpponentScore ?? opponent?.score ?? 0;
        const won = matchResult
            ? !matchResult.tied && matchResult.winnerId === profileId
            : activeGameType === "tug"
              ? netRopePosition >= TUG_WIN_THRESHOLD
              : score > oppScoreVal;
        const tied = matchResult
            ? matchResult.tied
            : activeGameType !== "tug" && score === oppScoreVal;

        const statusEmoji = tied ? "🤝" : won ? "🏆" : "💥";
        const statusTitle = tied ? "IT'S A TIE!" : won ? "YOU WON!" : "NICE TRY!";
        const statusColor = tied ? colors.purple : won ? colors.green : colors.orange;
        const opponentConnected = Boolean(opponent && opponent.connected);
        const oppDisplayName = lastOpponentName || opponent?.name || "OPPONENT";

        return (
            <ScrollView
                style={{
                    flex: 1,
                    backgroundColor: colors.bgBlack,
                }}
                contentContainerStyle={{
                    flexGrow: 1,
                    justifyContent: "center",
                    alignItems: "center",
                    paddingHorizontal: layout.screenPaddingH,
                    paddingVertical: spacing.xl,
                }}
                showsVerticalScrollIndicator={false}
            >
                <Animated.View entering={zoomInEntering300} style={{ alignItems: "center" }}>
                    <View
                        style={{
                            width: 96,
                            height: 96,
                            borderRadius: 48,
                            backgroundColor: colors.black,
                            borderWidth: 3,
                            borderColor: statusColor,
                            justifyContent: "center",
                            alignItems: "center",
                            marginBottom: spacing.md,
                            shadowColor: statusColor,
                            shadowOffset: { width: 4, height: 4 },
                            shadowOpacity: 1,
                            shadowRadius: 0,
                            elevation: 5,
                        }}
                    >
                        <Text style={{ fontSize: 48 }}>{statusEmoji}</Text>
                    </View>
                    <Text
                        style={{
                            fontSize: 56,
                            fontFamily: "Anton_400Regular",
                            color: statusColor,
                            textAlign: "center",
                            textTransform: "uppercase",
                            lineHeight: 56,
                            letterSpacing: 2,
                        }}
                    >
                        {statusTitle}
                    </Text>
                    {matchResult?.reason === "pong_win" && (
                        <Text
                            style={{
                                fontFamily: "Anton_400Regular",
                                fontSize: 14,
                                color: colors.white + "90",
                                marginTop: spacing.xs,
                                letterSpacing: 1,
                            }}
                        >
                            {won ? "FIRST TO 7 — YOU WIN THE MATCH! 🏓" : "OPPONENT REACHED 7 GOALS 🏓"}
                        </Text>
                    )}
                    {matchResult?.reason === "forfeit" && (
                        <Text
                            style={{
                                fontFamily: "Anton_400Regular",
                                fontSize: 14,
                                color: colors.white + "90",
                                marginTop: spacing.xs,
                                letterSpacing: 1,
                            }}
                        >
                            {won ? "OPPONENT DISCONNECTED — FORFEIT WIN" : "MATCH FORFEITED"}
                        </Text>
                    )}
                </Animated.View>

                {/* Score Cards */}
                <Animated.View
                    entering={FadeInUp.delay(300).duration(400)}
                    style={{ width: "100%", maxWidth: 340, marginTop: spacing.xxl, gap: spacing.lg }}
                >
                    {/* Your Score */}
                    <View
                        style={{
                            backgroundColor: colors.white,
                            borderRadius: layout.borderRadius.xl,
                            paddingHorizontal: spacing.xl,
                            paddingVertical: spacing.lg,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: layout.cardBorderWidth,
                            borderColor: colors.black,
                            shadowColor: colors.green,
                            shadowOffset: { width: 5, height: 5 },
                            shadowOpacity: 1,
                            shadowRadius: 0,
                            elevation: 4,
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, marginRight: 16 }}>
                            <View
                                style={{
                                    width: 48,
                                    height: 48,
                                    borderRadius: 24,
                                    backgroundColor: colors.green,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    flexShrink: 0,
                                }}
                            >
                                <Text style={{ fontSize: 24, fontFamily: "Anton_400Regular", color: colors.black }}>
                                    {displayName?.charAt(0).toUpperCase() || "P"}
                                </Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text
                                    style={{ color: colors.black, fontSize: 22, fontFamily: "Anton_400Regular" }}
                                    numberOfLines={1}
                                    ellipsizeMode="tail"
                                >
                                    {displayName}
                                </Text>
                            </View>
                        </View>
                        {activeGameType === "tug" ? (
                            won ? (
                                <Text style={{ fontSize: 36 }}>👑</Text>
                            ) : null
                        ) : (
                            <Text
                                style={{
                                    color: colors.black,
                                    fontSize: 44,
                                    fontFamily: "Anton_400Regular",
                                    flexShrink: 0,
                                }}
                            >
                                {score}
                            </Text>
                        )}
                    </View>

                    {/* Opponent Score */}
                    <View
                        style={{
                            backgroundColor: colors.white,
                            borderRadius: layout.borderRadius.xl,
                            paddingHorizontal: spacing.xl,
                            paddingVertical: spacing.lg,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: layout.cardBorderWidth,
                            borderColor: colors.black,
                            shadowColor: colors.purple,
                            shadowOffset: { width: 5, height: 5 },
                            shadowOpacity: 1,
                            shadowRadius: 0,
                            elevation: 4,
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, marginRight: 16 }}>
                            <View
                                style={{
                                    width: 48,
                                    height: 48,
                                    borderRadius: 24,
                                    backgroundColor: colors.purple,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    flexShrink: 0,
                                }}
                            >
                                <Text style={{ fontSize: 24, fontFamily: "Anton_400Regular", color: colors.black }}>
                                    {oppDisplayName.charAt(0).toUpperCase()}
                                </Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text
                                    style={{ color: colors.black, fontSize: 22, fontFamily: "Anton_400Regular" }}
                                    numberOfLines={1}
                                    ellipsizeMode="tail"
                                >
                                    {oppDisplayName}
                                </Text>
                            </View>
                        </View>
                        {activeGameType === "tug" ? (
                            !won && !tied ? (
                                <Text style={{ fontSize: 36 }}>👑</Text>
                            ) : null
                        ) : (
                            <Text
                                style={{
                                    color: colors.black,
                                    fontSize: 44,
                                    fontFamily: "Anton_400Regular",
                                    flexShrink: 0,
                                }}
                            >
                                {oppScoreVal}
                            </Text>
                        )}
                    </View>
                </Animated.View>

                {/* Game actions: Rematch and Quit */}
                <Animated.View
                    entering={FadeInUp.delay(500).duration(400)}
                    style={{ width: "100%", maxWidth: 340, marginTop: spacing.xxl, gap: spacing.sm }}
                >
                    {(() => {
                        if (!opponentConnected) {
                            return (
                                <View style={{ gap: spacing.sm, width: "100%" }}>
                                    <View style={[styles.declinedStateContainer, { backgroundColor: colors.wrong }]}>
                                        <Text style={styles.declinedStateText}>👋 OPPONENT LEFT THE MATCH</Text>
                                    </View>
                                    <View style={{ alignItems: "center", paddingVertical: spacing.xs }}>
                                        <Text
                                            style={{
                                                fontFamily: "Anton_400Regular",
                                                fontSize: 13,
                                                color: colors.white + "80",
                                                textAlign: "center",
                                            }}
                                        >
                                            YOU CANNOT REQUEST A REMATCH AS THEY HAVE ALREADY LEFT
                                        </Text>
                                    </View>
                                </View>
                            );
                        }

                        if (oppRematchState === "declined" || myRematchState === "declined") {
                            return (
                                <View style={styles.declinedStateContainer}>
                                    <Text style={styles.declinedStateText}>❌ REMATCH DECLINED</Text>
                                </View>
                            );
                        }

                        if (myRematchState === "requested" && oppRematchState !== "requested") {
                            return (
                                <View style={styles.rematchStateContainer}>
                                    <Text style={styles.rematchStateText}>⏳ WAITING FOR OPPONENT...</Text>
                                </View>
                            );
                        }

                        if (oppRematchState === "requested" && myRematchState === "none") {
                            return (
                                <View style={{ gap: spacing.sm, width: "100%" }}>
                                    <CTAButton
                                        label="⚔️ ACCEPT REMATCH"
                                        color="white"
                                        onPress={handleRequestRematch}
                                    />
                                    <CTAButton
                                        label="❌ DECLINE REMATCH"
                                        color="wrong"
                                        onPress={handleDeclineRematch}
                                    />
                                </View>
                            );
                        }

                        return (
                            <CTAButton
                                label="⚔️ REQUEST REMATCH"
                                color="white"
                                onPress={handleRequestRematch}
                            />
                        );
                    })()}

                    <CTAButton label="QUIT TO LOBBY" color="white" onPress={() => router.replace("/")} />
                </Animated.View>

                {/* Rematch Challenge Modal Overlay */}
                <Modal
                    visible={Boolean(
                        opponentConnected &&
                            oppRematchState === "requested" &&
                            myRematchState === "none"
                    )}
                    transparent={true}
                    animationType="fade"
                >
                    <View style={styles.challengeModalContainer}>
                        <View style={styles.challengeCard}>
                            <Text style={styles.challengeIcon}>⚡</Text>
                            <Text style={styles.challengeTitle}>REMATCH!</Text>
                            <Text style={styles.challengeMsg}>
                                {oppDisplayName} wants a rematch! Do you accept?
                            </Text>
                            <View style={{ gap: spacing.sm, width: "100%" }}>
                                <CTAButton
                                    label="⚔️ ACCEPT REMATCH"
                                    color="white"
                                    onPress={handleRequestRematch}
                                />
                                <CTAButton
                                    label="❌ DECLINE REMATCH"
                                    color="wrong"
                                    onPress={handleDeclineRematch}
                                />
                            </View>
                        </View>
                    </View>
                </Modal>
            </ScrollView>
        );
    }

    // ── PLAYING SCREEN ──
    const oppDisplayedScore = lastOpponentScore ?? opponent?.score ?? 0;
    const oppDisplayedQuestions = opponent?.questionsAnswered ?? 0;
    const oppDisplayedName = opponent?.name || lastOpponentName || "Opponent";

    // Tic-tac-toe derived display state (host is always X, guest is O)
    const tttMyIsHost = opponent ? !opponent.isHost : paramIsHost === "true";
    const tttMyWins = tttSnapshot ? (tttMyIsHost ? tttSnapshot.hostWins : tttSnapshot.guestWins) : score;
    const tttOppWins = tttSnapshot ? (tttMyIsHost ? tttSnapshot.guestWins : tttSnapshot.hostWins) : oppDisplayedScore;
    const tttWinningLine = tttSnapshot && tttSnapshot.roundWinnerId ? getWinningLine(tttSnapshot.board) : null;
    const tttBanner = !tttSnapshot
        ? "LOADING BOARD..."
        : tttSnapshot.roundWinnerId
          ? tttSnapshot.roundWinnerId === profileId
              ? "YOU WON THE ROUND!"
              : "OPPONENT WON THE ROUND"
          : tttSnapshot.roundDraw
            ? "ROUND DRAWN"
            : tttSnapshot.turnProfileId === profileId
              ? "YOUR TURN"
              : tttSnapshot.turnProfileId
                ? "OPPONENT'S TURN"
                : "WAITING...";

    return (
        <View
            style={{
                flex: 1,
                backgroundColor: colors.bgWhite,
            }}
        >
            <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
                {/* Header info */}
                <View style={{ marginBottom: spacing.md }}>
                    {/* Leave pill pinned top-left, above the score row */}
                    <View style={{ marginBottom: spacing.sm }}>
                        {leavePill}
                        {leaveConfirmModal}
                    </View>
                    {/* Points & Timer Row */}
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Animated.View style={[scoreStyle, { flex: 1 }]}>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 40,
                                    color: colors.black,
                                    lineHeight: 40,
                                }}
                            >
                                {activeGameType === "tug" ? pullCount : score}
                            </Text>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 10,
                                    color: colors.black + "60",
                                    marginTop: -2,
                                }}
                            >
                                {activeGameType === "tug" ? "PULLS" : "POINTS"}
                            </Text>
                        </Animated.View>

                        <View style={{ flex: 1, alignItems: "center" }}>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 28,
                                    color: timeLeft <= 5 ? colors.wrong : colors.black,
                                    lineHeight: 28,
                                }}
                            >
                                {activeGameType === "tug" ? "🪢 TUG" : timeLeft}
                            </Text>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 10,
                                    color: colors.black + "60",
                                    marginTop: -2,
                                }}
                            >
                                {activeGameType === "tug" ? "MODE" : "TIME LEFT"}
                            </Text>
                        </View>

                        <View style={{ flex: 1, alignItems: "flex-end" }}>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 40,
                                    color: colors.black,
                                    lineHeight: 40,
                                }}
                            >
                                {activeGameType === "tug" ? opponentPullCount : oppDisplayedScore}
                            </Text>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 10,
                                    color: colors.black + "60",
                                    marginTop: -2,
                                }}
                            >
                                {activeGameType === "tug" ? "PULLS" : "POINTS"}
                            </Text>
                        </View>
                    </View>

                    {/* Names Row (Fully Visible, Wraps to 2 lines instead of truncating) */}
                    <View
                        style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            marginTop: spacing.xs,
                        }}
                    >
                        <View style={{ flex: 1.2 }}>
                            <Text
                                style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black }}
                                numberOfLines={2}
                            >
                                {displayName || "You"}
                            </Text>
                        </View>
                        <View style={{ flex: 0.6 }} />
                        <View style={{ flex: 1.2, alignItems: "flex-end" }}>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 13,
                                    color: colors.black,
                                    textAlign: "right",
                                }}
                                numberOfLines={2}
                            >
                                {oppDisplayedName}
                                {opponent && !opponent.connected ? " (RECONNECTING...)" : ""}
                            </Text>
                        </View>
                    </View>
                </View>

                {/* Tug of War Visual Rope Component */}
                {activeGameType === "tug" && (
                    <View style={styles.ropeTrack}>
                        {/* Win line Left (You) */}
                        <View style={[styles.winLine, { left: "15%", borderColor: colors.green }]} />

                        {/* Win line Right (Opponent) */}
                        <View style={[styles.winLine, { right: "15%", borderColor: colors.purple }]} />

                        {/* Middle Line */}
                        <View style={[styles.middleLine]} />

                        {/* The Rope */}
                        <View style={styles.ropeLine} />

                        {/* Red Scarf (Ribbon) - animated dynamically */}
                        <Animated.View style={[styles.scarfContainer, animatedRopeStyle]}>
                            <View style={styles.redScarf} />
                            <View style={styles.scarfGlow} />
                        </Animated.View>

                        {/* Status Label */}
                        <View style={styles.tugStatusContainer}>
                            <Text style={styles.tugStatusText}>
                                {netRopePosition > 0
                                    ? `💥 PULLING TOWARDS YOU (+${netRopePosition})`
                                    : netRopePosition < 0
                                      ? `⚠️ PULLING TOWARDS OPPONENT (${netRopePosition})`
                                      : "🤝 ROPE IS IN THE MIDDLE"}
                            </Text>
                        </View>
                    </View>
                )}

                {/* Pong court (host top / guest bottom air hockey) */}
                {activeGameType === "pong" ? (
                    <View style={{ flex: 1, justifyContent: "center", paddingBottom: spacing.lg }}>
                        <PongCourt
                            mySide={pongMySide}
                            ballX={pongBallX}
                            ballY={pongBallY}
                            topPaddleX={pongTopPaddleX}
                            bottomPaddleX={pongBottomPaddleX}
                            myScore={score}
                            oppScore={oppDisplayedScore}
                            oppName={oppDisplayedName}
                            onPaddleMove={handlePongPaddleMove}
                        />
                    </View>
                ) : activeGameType === "ttt" ? (
                    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingBottom: spacing.xl }}>
                        {!tttSnapshot ? (
                            <View
                                style={{
                                    backgroundColor: colors.white,
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    borderRadius: layout.borderRadius.xl,
                                    paddingVertical: spacing.xl,
                                    paddingHorizontal: spacing.md,
                                    width: "100%",
                                    minHeight: 180,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    gap: spacing.md,
                                }}
                            >
                                <ActivityIndicator size="large" color={colors.black} />
                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 22, color: colors.black, textAlign: "center" }}>
                                    LOADING BOARD...
                                </Text>
                            </View>
                        ) : (
                            <View style={{ width: "100%", maxWidth: 360, alignItems: "center" }}>
                                <View
                                    style={{
                                        backgroundColor:
                                            tttSnapshot.roundWinnerId === profileId
                                                ? colors.green
                                                : tttSnapshot.roundWinnerId
                                                  ? colors.wrong
                                                  : tttSnapshot.turnProfileId === profileId
                                                    ? colors.green
                                                    : colors.purple,
                                        borderWidth: layout.cardBorderWidth,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.pill,
                                        paddingVertical: spacing.sm,
                                        paddingHorizontal: spacing.lg,
                                        marginBottom: spacing.md,
                                        shadowColor: colors.black,
                                        shadowOffset: { width: 4, height: 4 },
                                        shadowOpacity: 1,
                                        shadowRadius: 0,
                                        elevation: 4,
                                    }}
                                >
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 20, color: colors.black, textAlign: "center" }}>
                                        {tttBanner}
                                    </Text>
                                </View>

                                <View
                                    style={{
                                        backgroundColor: colors.white,
                                        borderWidth: layout.cardBorderWidth,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.pill,
                                        paddingVertical: spacing.xs,
                                        paddingHorizontal: spacing.md,
                                        marginBottom: spacing.lg,
                                    }}
                                >
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.black, textAlign: "center" }}>
                                        {`ROUND ${tttSnapshot.round}/${tttSnapshot.roundsTotal} · YOU ${tttMyWins} — ${tttOppWins} OPP · YOU ARE ${tttMyIsHost ? "X" : "O"}`}
                                    </Text>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.black + "80", textAlign: "center" }}>
                                        {tttSnapshot.starterProfileId === profileId
                                            ? "YOU STARTED THIS ROUND"
                                            : "OPPONENT STARTED THIS ROUND"}
                                    </Text>
                                </View>

                                <View style={{ width: "100%", gap: spacing.sm }}>
                                    {[0, 1, 2].map((row) => (
                                        <View key={row} style={{ flexDirection: "row", gap: spacing.sm }}>
                                            {[0, 1, 2].map((col) => {
                                                const cellIndex = row * 3 + col;
                                                const cell = tttSnapshot.board[cellIndex];
                                                const isWinCell = tttWinningLine ? tttWinningLine.includes(cellIndex) : false;
                                                const isDisabled =
                                                    tttPendingCell !== null ||
                                                    tttSnapshot.roundWinnerId !== null ||
                                                    tttSnapshot.roundDraw ||
                                                    tttSnapshot.turnProfileId !== profileId ||
                                                    cell !== null;
                                                return (
                                                    <TouchableOpacity
                                                        key={cellIndex}
                                                        activeOpacity={0.85}
                                                        disabled={isDisabled}
                                                        onPress={() => handleTttCellPress(cellIndex)}
                                                        style={{
                                                            flex: 1,
                                                            aspectRatio: 1,
                                                            backgroundColor: isWinCell
                                                                ? colors.yellow
                                                                : cell === "X"
                                                                  ? colors.green
                                                                  : cell === "O"
                                                                    ? colors.purple
                                                                    : colors.white,
                                                            borderWidth: layout.cardBorderWidth,
                                                            borderColor: colors.black,
                                                            borderRadius: layout.borderRadius.lg,
                                                            justifyContent: "center",
                                                            alignItems: "center",
                                                            shadowColor: colors.black,
                                                            shadowOffset: { width: 4, height: 4 },
                                                            shadowOpacity: 1,
                                                            shadowRadius: 0,
                                                            elevation: 3,
                                                            opacity: isDisabled && cell === null ? 0.75 : 1,
                                                        }}
                                                    >
                                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 52, lineHeight: 52, color: colors.black }}>
                                                            {cell ?? ""}
                                                        </Text>
                                                    </TouchableOpacity>
                                                );
                                            })}
                                        </View>
                                    ))}
                                </View>

                                {(tttSnapshot.roundWinnerId !== null || tttSnapshot.roundDraw) && !tttSnapshot.matchDecided ? (
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black + "80", marginTop: spacing.md, textAlign: "center" }}>
                                        {`NEXT ROUND ${Math.min(tttSnapshot.roundsTotal, tttSnapshot.round + 1)} STARTS SOON — ${tttSnapshot.starterProfileId === profileId ? "OPPONENT" : "YOU"} WILL START`}
                                    </Text>
                                ) : null}
                            </View>
                        )}
                    </View>
                ) : (activeGameType === "quiz" || activeGameType === "flags") &&
                questionsAnswered >= totalQuestions ? (
                    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingVertical: spacing.md }}>
                        {/* Animated Finish Banner */}
                        <Animated.View entering={zoomInEntering300} style={{ alignItems: "center", marginBottom: spacing.xl }}>
                            <View
                                style={{
                                    width: 72,
                                    height: 72,
                                    borderRadius: 36,
                                    backgroundColor: colors.green,
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    marginBottom: spacing.sm,
                                    shadowColor: colors.black,
                                    shadowOffset: { width: 4, height: 4 },
                                    shadowOpacity: 1,
                                    shadowRadius: 0,
                                }}
                            >
                                <Text style={{ fontSize: 36 }}>🏁</Text>
                            </View>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 28,
                                    color: colors.black,
                                    textAlign: "center",
                                }}
                            >
                                YOU COMPLETED ALL QUESTIONS!
                            </Text>
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 16,
                                    color: colors.black + "80",
                                    textAlign: "center",
                                    marginTop: 4,
                                }}
                            >
                                WAITING FOR OPPONENT TO FINISH... ⏳
                            </Text>
                        </Animated.View>

                        {/* Live Duel Race Track Card */}
                        <View
                            style={{
                                width: "100%",
                                maxWidth: 400,
                                backgroundColor: colors.black,
                                borderWidth: layout.cardBorderWidth,
                                borderColor: colors.black,
                                borderRadius: layout.borderRadius.xl,
                                padding: spacing.lg,
                                shadowColor: colors.purple,
                                shadowOffset: { width: 6, height: 6 },
                                shadowOpacity: 1,
                                shadowRadius: 0,
                            }}
                        >
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 18,
                                    color: colors.green,
                                    textAlign: "center",
                                    marginBottom: spacing.md,
                                    letterSpacing: 1,
                                }}
                            >
                                {activeGameType === "flags" ? "🏁 LIVE FLAG RACE TRACK" : "🏎️ LIVE QUIZ RACE TRACK"}
                            </Text>

                            {/* Lane 1: YOU */}
                            <View style={{ marginBottom: spacing.md }}>
                                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.green }}>
                                        YOU (FINISHED ✅)
                                    </Text>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.white }}>
                                        {questionsAnswered} / {totalQuestions} Qs ({score} pts)
                                    </Text>
                                </View>
                                <View
                                    style={{
                                        height: 20,
                                        backgroundColor: colors.white + "20",
                                        borderRadius: layout.borderRadius.pill,
                                        borderWidth: 2,
                                        borderColor: colors.white,
                                        overflow: "hidden",
                                        position: "relative",
                                    }}
                                >
                                    <View
                                        style={{
                                            height: "100%",
                                            width: `${Math.min(100, (questionsAnswered / totalQuestions) * 100)}%`,
                                            backgroundColor: colors.green,
                                        }}
                                    />
                                </View>
                            </View>

                            {/* Lane 2: OPPONENT */}
                            <View>
                                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.purple }}>
                                        {oppDisplayedName}{" "}
                                        {oppDisplayedQuestions >= totalQuestions ? "(FINISHED ✅)" : "(SOLVING... 🧠)"}
                                    </Text>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.white }}>
                                        {oppDisplayedQuestions} / {totalQuestions} Qs ({oppDisplayedScore} pts)
                                    </Text>
                                </View>
                                <View
                                    style={{
                                        height: 20,
                                        backgroundColor: colors.white + "20",
                                        borderRadius: layout.borderRadius.pill,
                                        borderWidth: 2,
                                        borderColor: colors.white,
                                        overflow: "hidden",
                                        position: "relative",
                                    }}
                                >
                                    <View
                                        style={{
                                            height: "100%",
                                            width: `${Math.min(100, (oppDisplayedQuestions / totalQuestions) * 100)}%`,
                                            backgroundColor: colors.purple,
                                        }}
                                    />
                                </View>
                            </View>
                        </View>

                        {/* Live Score Leader Status */}
                        <View
                            style={{
                                marginTop: spacing.xl,
                                backgroundColor: colors.white,
                                borderWidth: layout.cardBorderWidth,
                                borderColor: colors.black,
                                borderRadius: layout.borderRadius.lg,
                                padding: spacing.md,
                                width: "100%",
                                maxWidth: 400,
                            }}
                        >
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 14,
                                    color: colors.black,
                                    textAlign: "center",
                                }}
                            >
                                {score > oppDisplayedScore
                                    ? "🔥 YOU ARE CURRENTLY LEADING IN SCORE!"
                                    : score < oppDisplayedScore
                                      ? "⚡ OPPONENT HAS MORE POINTS! HANG IN THERE!"
                                      : "🤝 IT'S CURRENTLY A TIE! SO CLOSE!"}
                            </Text>
                        </View>
                    </View>
                ) : !currentQuestion ? (
                    <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
                        <View
                            style={{
                                backgroundColor: colors.white,
                                borderWidth: layout.cardBorderWidth,
                                borderColor: colors.black,
                                borderRadius: layout.borderRadius.xl,
                                paddingVertical: spacing.xl,
                                paddingHorizontal: spacing.md,
                                width: "100%",
                                minHeight: 180,
                                justifyContent: "center",
                                alignItems: "center",
                                gap: spacing.md,
                            }}
                        >
                            <ActivityIndicator size="large" color={colors.black} />
                            <Text
                                style={{
                                    fontFamily: "Anton_400Regular",
                                    fontSize: 22,
                                    color: colors.black,
                                    textAlign: "center",
                                }}
                            >
                                LOADING QUESTION...
                            </Text>
                        </View>
                    </View>
                ) : (
                    <>
                        {/* Question Card (Centered & Big Font) */}
                        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
                            <View style={{ width: "100%" }}>
                                <View
                                    style={{
                                        backgroundColor: colors.white,
                                        borderWidth: layout.cardBorderWidth,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.xl,
                                        paddingVertical: spacing.xl,
                                        paddingHorizontal: spacing.md,
                                        width: "100%",
                                        minHeight: 180,
                                        justifyContent: "center",
                                        alignItems: "center",
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize:
                                                activeGameType === "flags" ? 96 : activeGameType === "quiz" ? 24 : 64,
                                            color: colors.black,
                                            textAlign: "center",
                                            paddingHorizontal: activeGameType === "quiz" ? spacing.md : 0,
                                        }}
                                    >
                                        {currentQuestion.expression}
                                    </Text>
                                </View>
                            </View>
                        </View>

                        {/* Options Grid: 2 cards per row */}
                        <View
                            style={{
                                flexDirection: "row",
                                flexWrap: "wrap",
                                gap: spacing.md,
                                justifyContent: "space-between",
                                marginBottom: spacing.xxxl,
                            }}
                        >
                            {currentQuestion.options.map((option, i) => {
                                // No intermediate "selected" paint: options stay in their
                                // default look while the answer_result is in flight, then
                                // jump straight to correct (green) / wrong (red).
                                let state: "default" | "correct" | "wrong" | "disabled" = "default";
                                if (selectedOption !== null && correctOption !== null) {
                                    if (matchesOption(option, correctOption)) {
                                        state = "correct";
                                    } else if (
                                        matchesOption(option, selectedOption) &&
                                        !matchesOption(option, correctOption)
                                    ) {
                                        state = "wrong";
                                    } else {
                                        state = "disabled";
                                    }
                                }

                                return (
                                    <View key={`${questionIndex}-${i}`} style={{ width: "47%" }}>
                                        <AnswerButton
                                            label={option.toString()}
                                            state={state}
                                            disabled={selectedOption !== null || timeLeft <= 0}
                                            onPress={() => handleAnswer(option)}
                                        />
                                    </View>
                                );
                            })}
                        </View>
                    </>
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    leavePill: {
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: colors.white,
        borderWidth: 2,
        borderColor: colors.black,
        borderRadius: layout.borderRadius.pill,
        paddingHorizontal: spacing.md,
        paddingVertical: 6,
        shadowColor: colors.black,
        shadowOffset: { width: 2, height: 2 },
        shadowOpacity: 1,
        shadowRadius: 0,
        elevation: 2,
    },
    leavePillText: {
        fontFamily: "Anton_400Regular",
        fontSize: 13,
        letterSpacing: 1,
        color: colors.black,
    },
    rematchStateContainer: {
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        backgroundColor: colors.white,
        borderRadius: layout.borderRadius.pill,
        paddingVertical: spacing.md,
        alignItems: "center",
        justifyContent: "center",
    },
    rematchStateText: {
        fontFamily: "Anton_400Regular",
        fontSize: 20,
        color: colors.black,
        textTransform: "uppercase",
    },
    challengeModalContainer: {
        flex: 1,
        backgroundColor: overlay(0.85),
        justifyContent: "center",
        alignItems: "center",
        padding: spacing.xl,
    },
    challengeCard: {
        backgroundColor: colors.white,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        borderRadius: layout.borderRadius.xl,
        padding: spacing.xl,
        width: "100%",
        maxWidth: 360,
        alignItems: "center",
        shadowColor: colors.purple,
        shadowOffset: { width: 6, height: 6 },
        shadowOpacity: 1,
        shadowRadius: 0,
    },
    challengeIcon: {
        fontSize: 64,
        marginBottom: spacing.sm,
    },
    challengeTitle: {
        fontFamily: "Anton_400Regular",
        fontSize: 32,
        color: colors.black,
        textAlign: "center",
        marginBottom: spacing.xs,
    },
    challengeMsg: {
        fontFamily: "Anton_400Regular",
        fontSize: 16,
        color: colors.black + "80",
        textAlign: "center",
        lineHeight: 20,
        marginBottom: spacing.lg,
    },
    declinedStateContainer: {
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        backgroundColor: colors.wrong,
        borderRadius: layout.borderRadius.pill,
        paddingVertical: spacing.md,
        alignItems: "center",
        justifyContent: "center",
    },
    declinedStateText: {
        fontFamily: "Anton_400Regular",
        fontSize: 20,
        color: colors.white,
        textTransform: "uppercase",
    },
    ropeTrack: {
        width: "100%",
        height: 70,
        backgroundColor: colors.white,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        borderRadius: layout.borderRadius.xl,
        justifyContent: "center",
        position: "relative",
        overflow: "hidden",
        marginTop: spacing.sm,
        marginBottom: spacing.sm,
        shadowColor: colors.black,
        shadowOffset: { width: 4, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 0,
        elevation: 3,
    },
    winLine: {
        position: "absolute",
        top: 0,
        bottom: 0,
        width: 4,
        borderStyle: "dashed",
        borderWidth: 2,
    },
    middleLine: {
        position: "absolute",
        left: "50%",
        top: 0,
        bottom: 0,
        width: 2,
        backgroundColor: colors.black + "20",
    },
    ropeLine: {
        height: 6,
        backgroundColor: colors.rope,
        width: "100%",
        borderWidth: 1,
        borderColor: colors.black,
    },
    scarfContainer: {
        position: "absolute",
        top: "50%",
        marginTop: -16,
        marginLeft: -16,
        width: 32,
        height: 32,
        justifyContent: "center",
        alignItems: "center",
        zIndex: 10,
    },
    redScarf: {
        width: 12,
        height: 20,
        backgroundColor: colors.wrong,
        borderWidth: 2,
        borderColor: colors.black,
        borderRadius: 4,
        transform: [{ rotate: "15deg" }],
    },
    scarfGlow: {
        position: "absolute",
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: colors.wrong + "25",
        zIndex: -1,
    },
    tugStatusContainer: {
        position: "absolute",
        bottom: 4,
        left: 0,
        right: 0,
        alignItems: "center",
    },
    tugStatusText: {
        fontFamily: "Anton_400Regular",
        fontSize: 10,
        color: colors.black + "70",
        textTransform: "uppercase",
    },
});
