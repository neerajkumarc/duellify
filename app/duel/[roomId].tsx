import { useEffect, useState, useCallback, useRef } from "react";
import { View, Text, StyleSheet, Modal, ScrollView, ActivityIndicator, TouchableOpacity, useWindowDimensions } from "react-native";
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
    type SudokuState,
    type TttSnapshot,
    type UnblockState,
} from "@/lib/realtime";
import { UnblockBoard } from "../../components/UnblockBoard";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { CTAButton, AnswerButton } from "../../components/ui/Button";
import { Confetti } from "../../components/ui/Confetti";
import { getWinningLine } from "../../shared/tictactoe";
import { generateQuestion } from "../../shared/math";
import { generateFlagQuestions } from "../../shared/flags";
import { EMOTE_ALLOWLIST, isGameType } from "../../shared/protocol";
import { computeAnswerOutcome, matchesOption } from "../../shared/scoring";
import {
    applySudokuMove,
    generateSudokuPuzzle,
    nextSudokuEmptyCell,
    type SudokuPuzzle,
} from "../../shared/sudoku";
import {
    applyUnblockMove,
    findUnblockHint,
    isUnblockSolved,
    UNBLOCK_HINT_MOVE_PENALTY,
    UNBLOCK_HINTS_PER_PUZZLE,
    type UnblockBlock,
} from "../../shared/unblock";
import { isSoundMuted, playSound, setSoundMuted } from "../../lib/sounds";

const TUG_WIN_THRESHOLD = 5;

function parseGameType(raw?: string): GameType {
    return isGameType(raw) ? raw : "math";
}

interface MatchResultState {
    winnerId: string | null;
    tied: boolean;
    reason: MatchEndReason;
    finalScores: Record<string, FinalPlayerScore>;
}

function EmoteBubble({ emoji, mine }: { emoji: string; mine: boolean }) {
    return (
        <Animated.View entering={ZoomIn.duration(300).springify()} exiting={FadeOut.duration(200)}>
            <Animated.View
                entering={FadeInUp.duration(300)}
                style={{
                    backgroundColor: mine ? colors.green : colors.purple,
                    borderWidth: 2,
                    borderColor: colors.black,
                    borderRadius: 20,
                    paddingHorizontal: spacing.sm,
                    paddingVertical: 4,
                }}
            >
                <Text style={{ fontSize: 64 }}>{emoji}</Text>
            </Animated.View>
        </Animated.View>
    );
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
    const { width: winWidth, height: winHeight } = useWindowDimensions();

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
    // Client-authoritative scoring state (phone marks correctness locally).
    const [myStreak, setMyStreak] = useState<number>(0);
    const [lastScoreDelta, setLastScoreDelta] = useState<number | null>(null);
    // Room seed lives in seedRef (below): math/tug/flags questions are
    // deterministic from it, so the client generates its own next question.
    const [currentQuestion, setCurrentQuestion] = useState<QuestionPayload | null>(null);
    const [tttSnapshot, setTttSnapshot] = useState<TttSnapshot | null>(null);
    const [tttPendingCell, setTttPendingCell] = useState<number | null>(null);
    const [sudokuState, setSudokuState] = useState<SudokuState | null>(null);
    const [sudokuSelectedCell, setSudokuSelectedCell] = useState<number | null>(null);
    const [sudokuWrongCell, setSudokuWrongCell] = useState<number | null>(null);
    const [sudokuFlashCells, setSudokuFlashCells] = useState<number[]>([]);
    const [unblockState, setUnblockState] = useState<UnblockState | null>(null);
    const [unblockFlash, setUnblockFlash] = useState(false);
    const [unblockHint, setUnblockHint] = useState<{
        blockId: number;
        arrow: string;
    } | null>(null);
    const [oppUnblock, setOppUnblock] = useState({ solved: 0, adjusted: 0 });

    // Opponent & Rematch State
    const [opponent, setOpponent] = useState<DuelPlayerSnapshot | null>(null);
    const [lastOpponentName, setLastOpponentName] = useState<string | null>(null);
    const [lastOpponentScore, setLastOpponentScore] = useState<number | null>(null);
    const [lastOpponentPullCount, setLastOpponentPullCount] = useState<number | null>(null);
    const [myRematchState, setMyRematchState] = useState<RematchState>("none");
    const [oppRematchState, setOppRematchState] = useState<RematchState>("none");
    const [isGeneratingRematch, setIsGeneratingRematch] = useState<boolean>(false);
    const [matchResult, setMatchResult] = useState<MatchResultState | null>(null);
    const [emoteBubbles, setEmoteBubbles] = useState<{ id: string; emoji: string; mine: boolean }[]>([]);
    const [emoteCooldown, setEmoteCooldown] = useState(false);
    const [soundMuted, setSoundMutedState] = useState(isSoundMuted());
    const [roomError, setRoomError] = useState<string | null>(null);
    const [showLeaveConfirm, setShowLeaveConfirm] = useState<boolean>(false);

    // Refs for WebSocket handlers & timers
    const clientRef = useRef<DuelRoomClient | null>(null);
    const profileIdRef = useRef<string | null>(null);
    const phaseRef = useRef<RoomPhase>(phase);
    const activeGameTypeRef = useRef<GameType>(activeGameType);
    const tttNextRoundSentRef = useRef<string | null>(null);
    // Synchronous tap guards: set before any setState/re-render, so a second
    // tap landing in the same frame as the first can't double-submit, and a
    // tap always registers on the first touch (not after a re-render).
    const answeredQuestionRef = useRef<number | null>(null);
    const tttPendingRef = useRef<number | null>(null);
    // Sudoku refs mirror the latest render so tap handlers and WS echoes
    // always read fresh board/selection/score (no stale-closure taps).
    const sudokuStateRef = useRef<SudokuState | null>(null);
    const sudokuSelectedCellRef = useRef<number | null>(null);
    const sudokuPuzzleCacheRef = useRef<Map<string, SudokuPuzzle>>(new Map());
    const sudokuAdvanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const sudokuStashedAdvanceRef = useRef<SudokuState | null>(null);
    const sudokuFlashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Unblock refs mirror the latest render (same stale-closure reason as
    // sudoku): drag handlers + WS echoes must read fresh board/flash state.
    const unblockStateRef = useRef<UnblockState | null>(null);
    const unblockFlashRef = useRef(false);
    const unblockStashRef = useRef<UnblockState | null>(null);
    const unblockAdvanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const unblockHintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const unblockHistoryRef = useRef<UnblockBlock[][]>([]);
    const unblockInitialRef = useRef<UnblockBlock[]>([]);
    const scoreRef = useRef<number>(0);
    const pullCountRef = useRef<number>(0);
    const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Question-sequence refs (read by WS handlers / timers without stale
    // render closures). The sequence is per-player: seeded modes derive
    // question N from (seed, N) locally, quiz reads the chain the server
    // shipped with the first question. `currentIndexRef` is the highest
    // index this phone has shown — server resyncs may never move it backward
    // (that was the flip-to-previous-question bug).
    const currentIndexRef = useRef<number>(-1);
    const currentQuestionRef = useRef<QuestionPayload | null>(null);
    const seedRef = useRef<number | null>(null);
    const questionCountRef = useRef<number>(totalQuestions);
    const storedQuestionsRef = useRef<Map<number, QuestionPayload>>(new Map());
    const flagsCacheRef = useRef<{ key: string; list: QuestionPayload[] } | null>(null);
    // Highest questionsAnswered applied per player. Local answers advance this
    // before the server echo arrives, so a late lower-version score_update /
    // room_state can never roll the shown score back (then forward again).
    const scoreVersionRef = useRef<Map<string, number>>(new Map());
    const lastSelfEmoteAtRef = useRef(0);
    const emoteCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Emotes paint optimistically for the sender (instant, no WS round-trip)
    // and from the server echo for the opponent; anchors follow the sender's
    // side of the header. 1.8s lifetime keeps the stack short.
    const showEmoteBubble = useCallback((emoji: string, mine: boolean) => {
        const id = `${Date.now()}-${Math.random()}`;
        setEmoteBubbles((prev) => [...prev.slice(-5), { id, emoji, mine }]);
        setTimeout(() => {
            setEmoteBubbles((prev) => prev.filter((b) => b.id !== id));
        }, 1800);
    }, []);

    const handleEmotePress = (emoji: string) => {
        if (emoteCooldown || !profileId) return;
        lastSelfEmoteAtRef.current = Date.now();
        setEmoteCooldown(true);
        showEmoteBubble(emoji, true);
        clientRef.current?.sendEmote(emoji);
        if (emoteCooldownTimerRef.current) clearTimeout(emoteCooldownTimerRef.current);
        emoteCooldownTimerRef.current = setTimeout(() => setEmoteCooldown(false), 2000);
    };

    const shouldApplyScore = (
        profileId: string | null | undefined,
        version: number,
        force = false,
    ): boolean => {
        if (!profileId || !Number.isFinite(version)) return force;
        const seen = scoreVersionRef.current.get(profileId) ?? -1;
        if (!force && version < seen) return false;
        if (version > seen) scoreVersionRef.current.set(profileId, version);
        return true;
    };

    profileIdRef.current = profileId;
    phaseRef.current = phase;
    activeGameTypeRef.current = activeGameType;
    sudokuStateRef.current = sudokuState;
    sudokuSelectedCellRef.current = sudokuSelectedCell;
    unblockStateRef.current = unblockState;
    scoreRef.current = score;
    pullCountRef.current = pullCount;

    // --- Sudoku local-first helpers -------------------------------------
    // The room seed (seedRef, set from room_state/game_starting before any
    // sudoku_state) fully determines each puzzle, so the client derives
    // givens+solution locally and checks taps instantly. Server echoes are
    // merged without ever clearing selection or reverting a local fill.
    const setSudokuSelection = useCallback((cell: number | null) => {
        sudokuSelectedCellRef.current = cell;
        setSudokuSelectedCell(cell);
    }, []);

    const scheduleSudokuFlashClear = useCallback(() => {
        if (sudokuFlashTimeoutRef.current !== null) {
            clearTimeout(sudokuFlashTimeoutRef.current);
        }
        sudokuFlashTimeoutRef.current = setTimeout(() => {
            sudokuFlashTimeoutRef.current = null;
            setSudokuFlashCells([]);
            setSudokuWrongCell(null);
        }, 700);
    }, []);

    const deriveSudokuPuzzle = useCallback((puzzleIndex: number): SudokuPuzzle | null => {
        const seed = seedRef.current;
        if (seed === null) return null;
        const key = `${seed}:${puzzleIndex}`;
        const cached = sudokuPuzzleCacheRef.current.get(key);
        if (cached) return cached;
        try {
            const puzzle = generateSudokuPuzzle(puzzleIndex, seed);
            sudokuPuzzleCacheRef.current.set(key, puzzle);
            return puzzle;
        } catch {
            return null;
        }
    }, []);

    const clearSudokuTransient = useCallback(() => {
        if (sudokuAdvanceTimeoutRef.current !== null) {
            clearTimeout(sudokuAdvanceTimeoutRef.current);
            sudokuAdvanceTimeoutRef.current = null;
        }
        sudokuStashedAdvanceRef.current = null;
        sudokuStateRef.current = null;
        setSudokuState(null);
        setSudokuSelection(null);
        setSudokuWrongCell(null);
        setSudokuFlashCells([]);
    }, [setSudokuSelection]);

    // After the completion flash (700ms), move to the next puzzle: derived
    // locally when possible, else the stashed server state for it.
    const scheduleSudokuAdvance = useCallback((fromPuzzleIndex: number) => {
        if (sudokuAdvanceTimeoutRef.current !== null) {
            clearTimeout(sudokuAdvanceTimeoutRef.current);
        }
        sudokuAdvanceTimeoutRef.current = setTimeout(() => {
            sudokuAdvanceTimeoutRef.current = null;
            const cur = sudokuStateRef.current;
            const stashed = sudokuStashedAdvanceRef.current;
            sudokuStashedAdvanceRef.current = null;
            if (!cur || cur.puzzleIndex !== fromPuzzleIndex || cur.completed) return;
            const nextIndex = fromPuzzleIndex + 1;
            if (nextIndex >= cur.puzzlesTotal) return;
            const derived = deriveSudokuPuzzle(nextIndex);
            const next: SudokuState = stashed && stashed.puzzleIndex === nextIndex && !derived
                ? stashed
                : {
                      puzzleIndex: nextIndex,
                      givens: derived?.givens ?? stashed?.givens ?? cur.givens,
                      board: new Array<number | null>(cur.givens.length).fill(null),
                      puzzlesTotal: cur.puzzlesTotal,
                      completed: false,
                  };
            sudokuStateRef.current = next;
            setSudokuState(next);
            setSudokuFlashCells([]);
            setSudokuWrongCell(null);
            setSudokuSelection(nextSudokuEmptyCell(next.givens, next.board));
        }, 700);
    }, [deriveSudokuPuzzle, setSudokuSelection]);

    // Merge a server sudoku_state echo: same puzzle -> keep every local fill
    // and the current selection (server fills only adopted into locally empty
    // cells); next puzzle while our completion flash is showing -> stash it
    // for the scheduled advance instead of cutting the flash short.
    const mergeSudokuServerState = useCallback((incoming: SudokuState) => {
        const local = sudokuStateRef.current;
        if (local && incoming.puzzleIndex !== local.puzzleIndex) {
            const localComplete =
                !local.completed &&
                local.board.every((v, i) => v !== null || local.givens[i] !== null);
            if (
                incoming.puzzleIndex === local.puzzleIndex + 1 &&
                localComplete &&
                !incoming.completed
            ) {
                sudokuStashedAdvanceRef.current = incoming;
                if (sudokuAdvanceTimeoutRef.current === null) {
                    scheduleSudokuAdvance(local.puzzleIndex);
                }
                return;
            }
            // A different puzzle (advance we missed, resync): adopt wholesale.
            sudokuStateRef.current = incoming;
            setSudokuState(incoming);
            setSudokuFlashCells([]);
            setSudokuWrongCell(null);
            setSudokuSelection(
                incoming.completed ? null : nextSudokuEmptyCell(incoming.givens, incoming.board),
            );
            return;
        }
        if (!local) {
            sudokuStateRef.current = incoming;
            setSudokuState(incoming);
            setSudokuSelection(
                incoming.completed ? null : nextSudokuEmptyCell(incoming.givens, incoming.board),
            );
            return;
        }
        const mergedBoard = local.board.map((v, i) => v ?? incoming.board[i] ?? null);
        const merged: SudokuState = { ...incoming, board: mergedBoard };
        sudokuStateRef.current = merged;
        setSudokuState(merged);
        const sel = sudokuSelectedCellRef.current;
        if (incoming.completed) {
            setSudokuSelection(null);
        } else if (
            sel !== null &&
            (merged.givens[sel] !== null || merged.board[sel] !== null)
        ) {
            setSudokuSelection(nextSudokuEmptyCell(merged.givens, merged.board, sel));
        }
        // Otherwise selection (and any in-progress flash) is untouched.
    }, [scheduleSudokuAdvance, setSudokuSelection]);

    // --- Unblock local-first helpers -------------------------------------
    // Drags paint instantly from the shared validator; the server echo is
    // authoritative and merges without reflowing. On a solve the solved
    // board flashes for 700ms while the server's next-puzzle state is
    // stashed (generation there takes a beat); adoption then swaps boards.
    const adoptUnblockState = useCallback((incoming: UnblockState) => {
        const prev = unblockStateRef.current;
        unblockStateRef.current = incoming;
        setUnblockState(incoming);
        if (!prev || prev.puzzleIndex !== incoming.puzzleIndex) {
            unblockHistoryRef.current = [];
            unblockInitialRef.current = incoming.blocks.map((b) => ({ ...b }));
            setUnblockHint(null);
        }
    }, []);

    const clearUnblockTransient = useCallback(() => {
        if (unblockAdvanceTimeoutRef.current !== null) {
            clearTimeout(unblockAdvanceTimeoutRef.current);
            unblockAdvanceTimeoutRef.current = null;
        }
        if (unblockHintTimeoutRef.current !== null) {
            clearTimeout(unblockHintTimeoutRef.current);
            unblockHintTimeoutRef.current = null;
        }
        unblockStateRef.current = null;
        unblockFlashRef.current = false;
        unblockStashRef.current = null;
        unblockHistoryRef.current = [];
        unblockInitialRef.current = [];
        setUnblockState(null);
        setUnblockFlash(false);
        setUnblockHint(null);
        setOppUnblock({ solved: 0, adjusted: 0 });
    }, []);

    const scheduleUnblockAdvance = useCallback((fromPuzzleIndex: number, attempt = 0) => {
        if (unblockAdvanceTimeoutRef.current !== null) {
            clearTimeout(unblockAdvanceTimeoutRef.current);
        }
        unblockAdvanceTimeoutRef.current = setTimeout(() => {
            unblockAdvanceTimeoutRef.current = null;
            const stash = unblockStashRef.current;
            const cur = unblockStateRef.current;
            if (stash && cur && stash.puzzleIndex === fromPuzzleIndex + 1) {
                unblockStashRef.current = null;
                unblockFlashRef.current = false;
                setUnblockFlash(false);
                adoptUnblockState(stash);
                return;
            }
            // Server still generating the next puzzle: keep flashing and
            // retry briefly; after ~12s give up and let the next echo adopt.
            if (attempt < 40 && unblockFlashRef.current) {
                scheduleUnblockAdvance(fromPuzzleIndex, attempt + 1);
            } else {
                unblockFlashRef.current = false;
                setUnblockFlash(false);
            }
        }, attempt === 0 ? 700 : 300);
    }, [adoptUnblockState]);

    const mergeUnblockServerState = useCallback((incoming: UnblockState) => {
        const local = unblockStateRef.current;
        if (local && incoming.puzzleIndex !== local.puzzleIndex) {
            if (
                incoming.puzzleIndex === local.puzzleIndex + 1 &&
                unblockFlashRef.current
            ) {
                // Solved-board flash is showing: stash the next puzzle for
                // the scheduled advance instead of cutting the flash short.
                unblockStashRef.current = incoming;
                return;
            }
            if (incoming.puzzleIndex < local.puzzleIndex) return; // stale echo
            adoptUnblockState(incoming);
            return;
        }
        // Same puzzle (or first sighting): adopt wholesale. Local undo
        // history and the restart snapshot survive same-puzzle echoes
        // (adoptUnblockState only resets them on a puzzle change).
        adoptUnblockState(incoming);
    }, [adoptUnblockState]);

    // Flatten a payload's nextQuestion chain (quiz) into the local store.
    const storeQuestionChain = (q: QuestionPayload | null | undefined) => {
        let cur: QuestionPayload | null | undefined = q;
        while (cur) {
            storedQuestionsRef.current.set(cur.index, cur);
            cur = cur.nextQuestion;
        }
    };

    // This phone's question at `index` from (seed, index) — identical for
    // both players, advanced only when this player answers. Quiz has no
    // seed derivation, so it reads the server-shipped chain.
    const deriveQuestionAt = (index: number): QuestionPayload | null => {
        const gameType = activeGameTypeRef.current;
        if (gameType === "quiz") {
            return storedQuestionsRef.current.get(index) ?? null;
        }
        const seed = seedRef.current;
        if (seed === null || gameType === "ttt" || gameType === "sudoku" || gameType === "unblock") return null;
        if (gameType === "flags") {
            const count = questionCountRef.current;
            const key = `${seed}:${count}`;
            if (flagsCacheRef.current?.key !== key) {
                const list = generateFlagQuestions(count, seed).map((fq, i) => ({
                    index: i,
                    expression: fq.expression,
                    options: fq.options,
                    correctAnswer: fq.answer,
                    nextQuestion: null,
                }));
                flagsCacheRef.current = { key, list };
            }
            return flagsCacheRef.current.list[index] ?? null;
        }
        const gq = generateQuestion(index, seed);
        return {
            index,
            expression: gq.expression,
            options: gq.options,
            correctAnswer: gq.answer,
            nextQuestion: null,
        };
    };

    // Animations
    const scorePopScale = useSharedValue(1);
    const ropePositionShared = useSharedValue(0);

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

        const applyQuestion = (q: QuestionPayload) => {
            storeQuestionChain(q);
            // Monotonic: never move this phone backward or sideways onto a
            // question it already answered/showing. Stale resyncs (room_state
            // from a reconnect processed before our queued answer, the alarm
            // re-sending question 0 after game_starting already carried it)
            // are dropped instead of flipping the displayed question.
            if (q.index < currentIndexRef.current) return;
            if (q.index === currentIndexRef.current) return;
            // Mid-flash (answer tapped, timeout pending): stash the chain
            // above and let the pending timeout advance us — don't cut the
            // green/red flash short.
            if (flashTimeoutRef.current !== null) return;
            answeredQuestionRef.current = null;
            currentIndexRef.current = q.index;
            currentQuestionRef.current = q;
            setCurrentQuestion(q);
            setQuestionIndex(q.index);
            setSelectedOption(null);
            setCorrectOption(null);
        };

        const unsubscribe = client.subscribe((msg: DuelServerMessage) => {
            const myId = profileIdRef.current;

            switch (msg.type) {
                case "room_state": {
                    seedRef.current = msg.seed;
                    setActiveGameType(msg.gameType);
                    activeGameTypeRef.current = msg.gameType;
                    setQuizTopic(msg.quizTopic || "General Knowledge");
                    setTotalQuestions(
                        msg.gameType === "quiz" || msg.gameType === "flags" ? msg.questionCount || 15 : 999
                    );
                    questionCountRef.current =
                        msg.gameType === "quiz" || msg.gameType === "flags" ? msg.questionCount || 15 : 999;
                    setIsGeneratingRematch(msg.isGenerating);

                    // Sudoku is per-player and only exists mid-match: drop it
                    // for every other mode/phase, and keep it during a
                    // playing resync (the server re-sends sudoku_state right
                    // after room_state on join).
                    if (
                        msg.gameType !== "sudoku" ||
                        msg.phase === "lobby" ||
                        msg.phase === "countdown" ||
                        msg.phase === "finished"
                    ) {
                        clearSudokuTransient();
                    }
                    if (
                        msg.gameType !== "unblock" ||
                        msg.phase === "lobby" ||
                        msg.phase === "countdown" ||
                        msg.phase === "finished"
                    ) {
                        clearUnblockTransient();
                    }
                    if (msg.gameType === "unblock") {
                        const oppSnap = msg.players.find((p) => p.profileId !== myId);
                        if (oppSnap?.puzzlesSolved !== undefined) {
                            setOppUnblock({
                                solved: oppSnap.puzzlesSolved,
                                adjusted: oppSnap.adjustedMoves ?? 0,
                            });
                        }
                    }

                    if (msg.startedAt !== null) {
                        setStartTimeState(msg.startedAt);
                    }
                    if (msg.endsAt !== null) {
                        setEndsAtState(msg.endsAt);
                        setTimeLeft(client.getRemainingSeconds(msg.endsAt));
                    }

                    const me = msg.players.find((p) => p.profileId === myId);
                    const opp = msg.players.find((p) => p.profileId !== myId) ?? null;

                    // Lobby/countdown means scores were reset server-side:
                    // drop old versions so version 0 applies again.
                    if (msg.phase === "lobby" || msg.phase === "countdown") {
                        if (me) scoreVersionRef.current.delete(me.profileId);
                        if (opp) scoreVersionRef.current.delete(opp.profileId);
                    }
                    const applyMe = me
                        ? shouldApplyScore(me.profileId, me.questionsAnswered, msg.phase === "finished")
                        : false;
                    const applyOpp = opp
                        ? shouldApplyScore(opp.profileId, opp.questionsAnswered, msg.phase === "finished")
                        : false;

                    if (me) {
                        setDisplayName(me.name);
                        if (applyMe) {
                            setScore(me.score);
                            setMyStreak(me.streak);
                            setPullCount(me.pullCount);
                            setQuestionsAnswered(me.questionsAnswered);
                        }
                        // Server index can lag our locally-advanced index
                        // (answer still in flight) — applyQuestion is
                        // monotonic, so don't rewind the displayed index here.
                        if (me.questionIndex >= currentIndexRef.current) {
                            setQuestionIndex(me.questionIndex);
                        }
                        setMyRematchState(me.rematchState);
                    }

                    setOpponent((prev) =>
                        prev && opp && !applyOpp
                            ? { ...opp, score: prev.score, pullCount: prev.pullCount, questionsAnswered: prev.questionsAnswered }
                            : opp,
                    );
                    if (opp) {
                        setLastOpponentName(opp.name);
                        if (applyOpp) {
                            setLastOpponentScore(opp.score);
                            setLastOpponentPullCount(opp.pullCount);
                        }
                        setOppRematchState(opp.rematchState);
                    } else {
                        setOppRematchState("none");
                    }

                    if (msg.currentQuestion) {
                        applyQuestion(msg.currentQuestion);
                    }

                    if (msg.ttt) {
                        tttPendingRef.current = null;
                        setTttSnapshot(msg.ttt);
                        setTttPendingCell(null);
                    }

                    if (msg.phase === "finished") {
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
                    if (flashTimeoutRef.current !== null) {
                        clearTimeout(flashTimeoutRef.current);
                        flashTimeoutRef.current = null;
                    }
                    answeredQuestionRef.current = null;
                    seedRef.current = msg.seed;
                    setIsGeneratingRematch(false);
                    setActiveGameType(msg.gameType);
                    activeGameTypeRef.current = msg.gameType;
                    setQuizTopic(msg.quizTopic || "General Knowledge");
                    setTotalQuestions(
                        msg.gameType === "quiz" || msg.gameType === "flags" ? msg.questionCount || 15 : 999
                    );
                    questionCountRef.current =
                        msg.gameType === "quiz" || msg.gameType === "flags" ? msg.questionCount || 15 : 999;
                    // Fresh sequence for this match (also covers rematch).
                    currentIndexRef.current = -1;
                    currentQuestionRef.current = null;
                    storedQuestionsRef.current = new Map();
                    flagsCacheRef.current = null;
                    scoreVersionRef.current.clear();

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
                    setMyStreak(0);
                    setLastScoreDelta(null);
                    // Hold question 0 now (countdown screen still renders on
                    // top) so play starts instantly for both phones. Quiz
                    // uses the server-shipped chain; seeded modes derive
                    // locally from the seed if it wasn't shipped.
                    storeQuestionChain(msg.firstQuestion);
                    const firstQ =
                        msg.firstQuestion ??
                        (msg.gameType === "math" || msg.gameType === "tug" || msg.gameType === "flags"
                            ? deriveQuestionAt(0)
                            : null);
                    if (firstQ) {
                        currentIndexRef.current = firstQ.index;
                        currentQuestionRef.current = firstQ;
                        setQuestionIndex(firstQ.index);
                    }
                    setCurrentQuestion(firstQ);
                    setTttSnapshot(null);
                    tttPendingRef.current = null;
                    setTttPendingCell(null);
                    tttNextRoundSentRef.current = null;
                    clearSudokuTransient();
                    clearUnblockTransient();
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
                    break;
                }

                case "question": {
                    if (phaseRef.current === "countdown") {
                        setPhase("playing");
                    }
                    applyQuestion(msg.question);
                    break;
                }

                case "ttt_state": {
                    tttPendingRef.current = null;
                    setTttSnapshot(msg.ttt);
                    setTttPendingCell(null);
                    if (phaseRef.current === "countdown") {
                        setPhase("playing");
                    }
                    break;
                }

                case "sudoku_state": {
                    // Echoes never clear selection or revert local fills (see
                    // mergeSudokuServerState): the tap already painted locally.
                    mergeSudokuServerState({
                        puzzleIndex: msg.puzzleIndex,
                        givens: msg.givens,
                        board: msg.board,
                        puzzlesTotal: msg.puzzlesTotal,
                        completed: msg.completed,
                    });
                    if (phaseRef.current === "countdown") {
                        setPhase("playing");
                    }
                    break;
                }

                case "unblock_state": {
                    mergeUnblockServerState({
                        puzzleIndex: msg.puzzleIndex,
                        blocks: msg.blocks,
                        optimalMoves: msg.optimalMoves,
                        puzzlesTotal: msg.puzzlesTotal,
                        completed: msg.completed,
                        puzzleMoves: msg.puzzleMoves,
                        totalMoves: msg.totalMoves,
                        adjustedMoves: msg.adjustedMoves,
                        hintsUsed: msg.hintsUsed,
                    });
                    if (phaseRef.current === "countdown") {
                        setPhase("playing");
                    }
                    break;
                }

                case "score_update": {
                    for (const p of msg.players) {
                        // Stale echo (version below what this phone already
                        // applied locally): skip, or the score flickers back.
                        if (!shouldApplyScore(p.profileId, p.questionsAnswered)) continue;
                        if (p.profileId === myId) {
                            // Sudoku score changes per cell, not per
                            // questionsAnswered version, so a stale echo for an
                            // earlier tap can arrive after a later tap already
                            // applied locally: never roll the shown score back.
                            const isSudoku = activeGameTypeRef.current === "sudoku";
                            const nextScore = isSudoku
                                ? Math.max(p.score, scoreRef.current)
                                : p.score;
                            const nextPulls = isSudoku
                                ? Math.max(p.pullCount, pullCountRef.current)
                                : p.pullCount;
                            scoreRef.current = nextScore;
                            pullCountRef.current = nextPulls;
                            setScore(nextScore);
                            setMyStreak(p.streak);
                            setPullCount(nextPulls);
                            setQuestionsAnswered(p.questionsAnswered);
                        } else {
                            if (p.puzzlesSolved !== undefined) {
                                setOppUnblock({
                                    solved: p.puzzlesSolved,
                                    adjusted: p.adjustedMoves ?? 0,
                                });
                            }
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

                case "emote": {
                    const mine = msg.profileId === myId;
                    // The sender already painted its optimistic bubble.
                    if (mine && Date.now() - lastSelfEmoteAtRef.current < 1500) {
                        break;
                    }
                    playSound("emote");
                    showEmoteBubble(msg.emoji, mine);
                    break;
                }

                case "match_end": {
                    if (flashTimeoutRef.current !== null) {
                        clearTimeout(flashTimeoutRef.current);
                        flashTimeoutRef.current = null;
                    }
                    setMatchResult({
                        winnerId: msg.winnerId,
                        tied: msg.tied,
                        reason: msg.reason,
                        finalScores: msg.finalScores,
                    });

                    if (myId && msg.finalScores[myId]) {
                        const myFinal = msg.finalScores[myId];
                        shouldApplyScore(myFinal.profileId, myFinal.questionsAnswered, true);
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
                        shouldApplyScore(oppFinal.profileId, oppFinal.questionsAnswered, true);
                        setLastOpponentName(oppFinal.name);
                        setLastOpponentScore(oppFinal.score);
                        setLastOpponentPullCount(oppFinal.pullCount);
                    }

                    const wonMatch = !msg.tied && msg.winnerId === myId;
                    playSound(wonMatch ? "win" : "lose");
                    if (activeGameTypeRef.current === "tug") {
                        if (wonMatch) {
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
                        msg.code === "INVALID_PUZZLE_INDEX" ||
                        msg.code === "INVALID_VALUE" ||
                        msg.code === "CELL_FIXED" ||
                        msg.code === "ALREADY_FINISHED" ||
                        msg.code === "MATCH_NOT_STARTED" ||
                        msg.code === "INVALID_MOVE" ||
                        msg.code === "HINT_LIMIT" ||
                        msg.code === "NOTHING_TO_UNDO"
                    ) {
                        answeredQuestionRef.current = null;
                        tttPendingRef.current = null;
                        setSelectedOption(null);
                        setTttPendingCell(null);
                        setUnblockHint(null);
                        // Sudoku selection deliberately survives errors/echoes:
                        // a rejected or duplicate tap must not lose focus.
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
            if (flashTimeoutRef.current !== null) {
                clearTimeout(flashTimeoutRef.current);
                flashTimeoutRef.current = null;
            }
            if (sudokuFlashTimeoutRef.current !== null) {
                clearTimeout(sudokuFlashTimeoutRef.current);
                sudokuFlashTimeoutRef.current = null;
            }
            if (sudokuAdvanceTimeoutRef.current !== null) {
                clearTimeout(sudokuAdvanceTimeoutRef.current);
                sudokuAdvanceTimeoutRef.current = null;
            }
            if (unblockAdvanceTimeoutRef.current !== null) {
                clearTimeout(unblockAdvanceTimeoutRef.current);
                unblockAdvanceTimeoutRef.current = null;
            }
            if (unblockHintTimeoutRef.current !== null) {
                clearTimeout(unblockHintTimeoutRef.current);
                unblockHintTimeoutRef.current = null;
            }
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
        showEmoteBubble,
        router,
        clearSudokuTransient,
        mergeSudokuServerState,
        clearUnblockTransient,
        mergeUnblockServerState,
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
                    if (countdownValueRef.current !== 0) {
                        countdownValueRef.current = 0;
                        playSound("go");
                    }
                    setPhase("playing");
                } else if (remaining !== countdownValueRef.current) {
                    countdownValueRef.current = remaining;
                    setCountdownValue(remaining);
                    playSound("tick");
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
            ropePositionShared.value = netRopePosition;
        }
    }, [netRopePosition, activeGameType, ropePositionShared]);

    const animatedRopeStyle = useAnimatedStyle(() => {
        const leftOffset = 50 - (ropePositionShared.value / 5) * 35;
        return {
            left: `${leftOffset}%`,
        };
    });

    const handleAnswer = useCallback(
        (selectedAnswer: number | string) => {
            if (phase !== "playing") return;
            if (timeLeft <= 0) return;
            if (!currentQuestion || !clientRef.current) return;
            // Ref guard (synchronous, before setState): the first tap wins
            // instantly and repeat taps in the same frame can't re-submit.
            if (answeredQuestionRef.current === currentQuestion.index) return;
            answeredQuestionRef.current = currentQuestion.index;

            // Optimistic local paint: the correct answer shipped with the
            // question, so the flash and score preview are instant. The
            // server recomputes the authoritative totals from the same
            // shared formula and broadcasts them.
            const correct = matchesOption(selectedAnswer, currentQuestion.correctAnswer);
            const outcome = computeAnswerOutcome({
                correct,
                isTug: activeGameType === "tug",
                state: { score, streak: myStreak, pullCount, questionsAnswered },
            });

            // Record the new version now, before the server echo can arrive:
            // a late echo for the previous answer must not roll this back.
            shouldApplyScore(profileIdRef.current, outcome.questionsAnswered);
            setScore(outcome.score);
            setMyStreak(outcome.streak);
            setPullCount(outcome.pullCount);
            setQuestionsAnswered(outcome.questionsAnswered);
            setLastScoreDelta(outcome.score - score);

            playSound(correct ? "correct" : "wrong");
            if (correct) {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                scorePopScale.value = withSequence(
                    withTiming(1.2, { duration: 150 }),
                    withTiming(1, { duration: 150 })
                );
            } else {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            }

            clientRef.current.submitAnswer(currentQuestion.index, selectedAnswer);

            // Green/red flash painted instantly from the local correct
            // answer (no server wait), then advance after a short beat.
            // Next question is derived HERE from (seed, index) / the stored
            // quiz chain at fire time — only this phone advances, exactly one
            // index per answer, whatever the opponent or a resync is doing.
            setSelectedOption(selectedAnswer);
            setCorrectOption(currentQuestion.correctAnswer);
            if (flashTimeoutRef.current !== null) {
                clearTimeout(flashTimeoutRef.current);
            }
            const answeredIndex = currentQuestion.index;
            flashTimeoutRef.current = setTimeout(() => {
                flashTimeoutRef.current = null;
                answeredQuestionRef.current = null;
                setSelectedOption(null);
                setCorrectOption(null);
                // A resync may have moved us past this question meanwhile.
                if (currentIndexRef.current !== answeredIndex) return;
                const next =
                    deriveQuestionAt(answeredIndex + 1) ??
                    currentQuestionRef.current?.nextQuestion ??
                    null;
                if (next) {
                    storeQuestionChain(next);
                    currentIndexRef.current = next.index;
                    currentQuestionRef.current = next;
                    setCurrentQuestion(next);
                    setQuestionIndex(next.index);
                } else {
                    setCurrentQuestion(null);
                }
            }, 300);
        },
        [phase, timeLeft, currentQuestion, score, myStreak, pullCount, questionsAnswered, activeGameType, scorePopScale]
    );

    const handleTttCellPress = useCallback(
        (cellIndex: number) => {
            if (activeGameType !== "ttt" || phase !== "playing") return;
            if (!tttSnapshot || !clientRef.current || !profileId) return;
            if (tttPendingRef.current !== null) return;
            if (tttSnapshot.roundWinnerId !== null || tttSnapshot.roundDraw) return;
            if (tttSnapshot.turnProfileId !== profileId) return;
            if (tttSnapshot.board[cellIndex] !== null) return;
            tttPendingRef.current = cellIndex;
            // Optimistic paint (yellow pending cell) until the server's
            // ttt_state confirms the move (or an error clears it).
            setTttPendingCell(cellIndex);
            clientRef.current.tttMove(cellIndex);
        },
        [activeGameType, phase, tttSnapshot, profileId]
    );

    const handleSudokuCellPress = (cellIndex: number) => {
        if (activeGameType !== "sudoku" || phase !== "playing") return;
        const state = sudokuStateRef.current ?? sudokuState;
        if (!state || state.completed) return;
        if (state.givens[cellIndex] !== null) return;
        if (state.board[cellIndex] !== null) return;
        setSudokuSelection(cellIndex);
    };

    // Local-first checking: derive the puzzle from (seed, puzzleIndex) and
    // apply the shared scoring helper instantly — no pending state, no
    // waiting for the WS echo. The move is still sent fire-and-forget so the
    // DuelRoom can sync the opponent, persist the score and detect match end;
    // its sudoku_state echo merges without reverting this fill.
    const handleSudokuNumberPress = (value: number) => {
        if (activeGameType !== "sudoku" || phase !== "playing") return;
        const state = sudokuStateRef.current ?? sudokuState;
        if (!state || state.completed) return;
        const cellIndex = sudokuSelectedCellRef.current ?? sudokuSelectedCell;
        if (cellIndex === null || !clientRef.current) return;
        if (state.givens[cellIndex] !== null) return;
        if (state.board[cellIndex] !== null) return;

        clientRef.current.sudokuMove(state.puzzleIndex, cellIndex, value);

        const derived = deriveSudokuPuzzle(state.puzzleIndex);
        const puzzle =
            derived && derived.givens.every((g, i) => g === state.givens[i]) ? derived : null;
        if (!puzzle) {
            // No usable local solution (seed missing / derivable givens don't
            // match the server's): fall back to the server echo, which merges
            // the result in. Selection is kept either way.
            return;
        }

        const result = applySudokuMove(puzzle, state.board, cellIndex, value, scoreRef.current);
        scoreRef.current = result.score;
        setScore(result.score);
        setLastScoreDelta(result.gained);

        if (!result.correct) {
            // Red flash, score −3 (min 0) — and selection stays on this cell
            // so the player can try another number without re-tapping it.
            playSound("wrong");
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            setSudokuWrongCell(cellIndex);
            scheduleSudokuFlashClear();
            return;
        }

        playSound("correct");
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        scorePopScale.value = withSequence(
            withTiming(1.2, { duration: 150 }),
            withTiming(1, { duration: 150 }),
        );
        pullCountRef.current += 1;
        setPullCount(pullCountRef.current);

        const nextState: SudokuState = { ...state, board: result.board };
        sudokuStateRef.current = nextState;
        setSudokuState(nextState);
        setSudokuWrongCell(null);
        setSudokuFlashCells(result.flashedCells);
        scheduleSudokuFlashClear();

        if (result.puzzleComplete) {
            const answered = state.puzzleIndex + 1;
            shouldApplyScore(profileIdRef.current, answered);
            setQuestionsAnswered(answered);
            if (answered >= state.puzzlesTotal) {
                const completedState: SudokuState = { ...nextState, completed: true };
                sudokuStateRef.current = completedState;
                setSudokuState(completedState);
                setSudokuSelection(null);
            } else {
                // Keep the solved board up for the green flash, then advance
                // locally (a stashed server advance is used only if local
                // derivation is unavailable — see scheduleSudokuAdvance).
                setSudokuSelection(null);
                scheduleSudokuAdvance(state.puzzleIndex);
            }
        } else {
            // Focus moves to the next empty cell (wrapping) after a fill.
            setSudokuSelection(nextSudokuEmptyCell(state.givens, result.board, cellIndex));
        }
    };

    // --- Unblock handlers --------------------------------------------------
    // Local-first: apply the shared validator instantly, send fire-and-forget;
    // the DuelRoom re-validates, counts per-cell moves and stays authoritative.
    const handleUnblockMove = useCallback(
        (blockId: number, toX: number, toY: number) => {
            if (activeGameType !== "unblock" || phase !== "playing") return;
            if (unblockFlashRef.current) return;
            const state = unblockStateRef.current;
            if (!state || state.completed || !clientRef.current) return;
            const block = state.blocks.find((b) => b.id === blockId);
            if (!block) return;
            const next = applyUnblockMove(state.blocks, blockId, toX, toY);
            if (!next) return;
            const dist = Math.abs(toX - block.x) + Math.abs(toY - block.y);
            if (dist === 0) return;
            unblockHistoryRef.current = [
                ...unblockHistoryRef.current.slice(-299),
                state.blocks.map((b) => ({ ...b })),
            ];
            const solved = isUnblockSolved(next);
            const nextState: UnblockState = {
                ...state,
                blocks: next,
                puzzleMoves: state.puzzleMoves + dist,
                totalMoves: state.totalMoves + dist,
                adjustedMoves: state.adjustedMoves + dist,
            };
            unblockStateRef.current = nextState;
            setUnblockState(nextState);
            setUnblockHint(null);
            clientRef.current.unblockMove(state.puzzleIndex, blockId, toX, toY);
            if (solved) {
                playSound("correct");
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                const answered = state.puzzleIndex + 1;
                shouldApplyScore(profileIdRef.current, answered);
                setQuestionsAnswered(answered);
                if (answered < state.puzzlesTotal) {
                    unblockFlashRef.current = true;
                    setUnblockFlash(true);
                    scheduleUnblockAdvance(state.puzzleIndex);
                }
            } else {
                playSound("tick");
                Haptics.selectionAsync().catch(() => {});
            }
        },
        [activeGameType, phase, scheduleUnblockAdvance]
    );

    const handleUnblockUndo = () => {
        if (activeGameType !== "unblock" || phase !== "playing") return;
        if (unblockFlashRef.current) return;
        const state = unblockStateRef.current;
        if (!state || state.completed || !clientRef.current) return;
        const previous = unblockHistoryRef.current.pop();
        if (!previous) return;
        const nextState: UnblockState = { ...state, blocks: previous };
        unblockStateRef.current = nextState;
        setUnblockState(nextState);
        setUnblockHint(null);
        playSound("tick");
        clientRef.current.unblockUndo(state.puzzleIndex);
    };

    const handleUnblockRestart = () => {
        if (activeGameType !== "unblock" || phase !== "playing") return;
        if (unblockFlashRef.current) return;
        const state = unblockStateRef.current;
        if (!state || state.completed || !clientRef.current) return;
        const initial =
            unblockInitialRef.current.length > 0
                ? unblockInitialRef.current.map((b) => ({ ...b }))
                : state.blocks;
        unblockHistoryRef.current = [];
        const nextState: UnblockState = {
            ...state,
            blocks: initial,
            puzzleMoves: 0,
            hintsUsed: 0,
        };
        unblockStateRef.current = nextState;
        setUnblockState(nextState);
        setUnblockHint(null);
        playSound("tick");
        clientRef.current.unblockRestart(state.puzzleIndex);
    };

    const handleUnblockHint = () => {
        if (activeGameType !== "unblock" || phase !== "playing") return;
        if (unblockFlashRef.current) return;
        const state = unblockStateRef.current;
        if (!state || state.completed || !clientRef.current) return;
        if (state.hintsUsed >= UNBLOCK_HINTS_PER_PUZZLE) return;
        const hint = findUnblockHint(state.blocks);
        if (!hint) return;
        const block = state.blocks.find((b) => b.id === hint.blockId);
        if (!block) return;
        const arrow = block.horizontal
            ? hint.toX > block.x
                ? "→"
                : "←"
            : hint.toY > block.y
              ? "↓"
              : "↑";
        setUnblockHint({ blockId: hint.blockId, arrow });
        const nextState: UnblockState = {
            ...state,
            hintsUsed: state.hintsUsed + 1,
            adjustedMoves: state.adjustedMoves + UNBLOCK_HINT_MOVE_PENALTY,
        };
        unblockStateRef.current = nextState;
        setUnblockState(nextState);
        if (unblockHintTimeoutRef.current !== null) {
            clearTimeout(unblockHintTimeoutRef.current);
        }
        unblockHintTimeoutRef.current = setTimeout(() => {
            unblockHintTimeoutRef.current = null;
            setUnblockHint(null);
        }, 2500);
        playSound("matched");
        clientRef.current.unblockHint(state.puzzleIndex);
    };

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

    const soundPill = (
        <TouchableOpacity
            onPress={() => {
                const next = !soundMuted;
                setSoundMuted(next);
                setSoundMutedState(next);
            }}
            activeOpacity={0.8}
            style={styles.leavePill}
            accessibilityLabel={soundMuted ? "Unmute sounds" : "Mute sounds"}
        >
            <Text style={styles.leavePillText}>{soundMuted ? "🔇" : "🔊"}</Text>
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
                            fontSize: Math.min(160, winWidth * 0.5),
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
                        flexDirection: "row",
                        gap: spacing.xs,
                    }}
                >
                    {leavePill}
                    {soundPill}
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
        const myFinal = profileId ? matchResult?.finalScores[profileId] : undefined;

        return (
          <View style={{ flex: 1, backgroundColor: colors.bgBlack }}>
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
                            fontSize: Math.min(56, winWidth * 0.16),
                            fontFamily: "Anton_400Regular",
                            color: statusColor,
                            textAlign: "center",
                            textTransform: "uppercase",
                            lineHeight: Math.min(56, winWidth * 0.16),
                            letterSpacing: 2,
                        }}
                    >
                        {statusTitle}
                    </Text>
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
                                {myFinal?.ratingDelta !== undefined && (
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize: 12,
                                            color: myFinal.ratingDelta >= 0 ? colors.green : colors.wrong,
                                        }}
                                    >
                                        ⚡ {myFinal.ratingAfter} ({myFinal.ratingDelta >= 0 ? "+" : ""}
                                        {myFinal.ratingDelta})
                                    </Text>
                                )}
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
            {won && !tied && <Confetti />}
          </View>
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
            <View style={{ flex: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
                {/* Header info */}
                <View style={{ marginBottom: spacing.md }}>
                    {/* Leave pill pinned top-left, above the score row */}
                    <View style={{ marginBottom: spacing.sm, flexDirection: "row", gap: spacing.xs }}>
                        {leavePill}
                        {soundPill}
                        {leaveConfirmModal}
                    </View>
                    {/* Points & Timer Row */}
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", position: "relative" }}>
                        <Animated.View style={[scoreStyle, { flex: 1 }]}>
                            <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing.xs }}>
                                <Text
                                    style={{
                                        fontFamily: "Anton_400Regular",
                                        fontSize: winWidth < 360 ? 32 : 40,
                                        color: colors.black,
                                        lineHeight: 40,
                                    }}
                                >
                                    {activeGameType === "tug" ? pullCount : score}
                                </Text>
                                {activeGameType !== "tug" && lastScoreDelta !== null && lastScoreDelta !== 0 && (
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize: 16,
                                            color: lastScoreDelta > 0 ? colors.orange : colors.wrong,
                                        }}
                                    >
                                        {lastScoreDelta > 0 ? `+${lastScoreDelta}` : lastScoreDelta}
                                    </Text>
                                )}
                            </View>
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
                                    fontSize: winWidth < 360 ? 32 : 40,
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

                        {/* Emote overlay: absolute over the points row (anchored
                            by sender side) so bubbles never push the question down. */}
                        <View
                            pointerEvents="none"
                            style={{
                                position: "absolute",
                                left: 0,
                                right: 0,
                                top: -16,
                                flexDirection: "row",
                                justifyContent: "space-between",
                                zIndex: 10,
                            }}
                        >
                            <View style={{ flex: 1, alignItems: "flex-start", gap: spacing.xs }}>
                                {emoteBubbles.filter((b) => b.mine).map((bubble) => (
                                    <EmoteBubble key={bubble.id} emoji={bubble.emoji} mine />
                                ))}
                            </View>
                            <View style={{ flex: 1, alignItems: "flex-end", gap: spacing.xs }}>
                                {emoteBubbles.filter((b) => !b.mine).map((bubble) => (
                                    <EmoteBubble key={bubble.id} emoji={bubble.emoji} mine={false} />
                                ))}
                            </View>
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

                    {/* Emote bar: the only in-duel chat, a fixed allowlist.
                        Dimmed during the 2s server rate-limit window so a press
                        is never silently swallowed. */}
                    <View
                        style={{
                            flexDirection: "row",
                            justifyContent: "center",
                            gap: spacing.xs,
                            marginTop: spacing.sm,
                            opacity: emoteCooldown ? 0.4 : 1,
                        }}
                    >
                        {EMOTE_ALLOWLIST.map((emoji) => (
                            <TouchableOpacity
                                key={emoji}
                                onPress={() => handleEmotePress(emoji)}
                                disabled={emoteCooldown}
                                style={{
                                    backgroundColor: colors.white,
                                    borderWidth: 2,
                                    borderColor: colors.black,
                                    borderRadius: 14,
                                    paddingHorizontal: 6,
                                    paddingVertical: 2,
                                }}
                            >
                                <Text style={{ fontSize: 16 }}>{emoji}</Text>
                            </TouchableOpacity>
                        ))}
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

                {activeGameType === "ttt" ? (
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
                                    minHeight: winHeight < 700 ? 120 : 180,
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
                                                        hitSlop={4}
                                                        onPressIn={() => handleTttCellPress(cellIndex)}
                                                        style={{
                                                            flex: 1,
                                                            aspectRatio: 1,
                                                            backgroundColor: isWinCell
                                                                ? colors.yellow
                                                                : cell === "X"
                                                                  ? colors.green
                                                                  : cell === "O"
                                                                    ? colors.purple
                                                                    : tttPendingCell === cellIndex
                                                                      ? colors.yellow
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
                                                            opacity: isDisabled && cell === null && tttPendingCell !== cellIndex ? 0.75 : 1,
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
                ) : activeGameType === "sudoku" ? (
                    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingBottom: spacing.xl }}>
                        {!sudokuState ? (
                            <View
                                style={{
                                    backgroundColor: colors.white,
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    borderRadius: layout.borderRadius.xl,
                                    paddingVertical: spacing.xl,
                                    paddingHorizontal: spacing.md,
                                    width: "100%",
                                    minHeight: winHeight < 700 ? 120 : 180,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    gap: spacing.md,
                                }}
                            >
                                <ActivityIndicator size="large" color={colors.black} />
                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 22, color: colors.black, textAlign: "center" }}>
                                    LOADING PUZZLE...
                                </Text>
                            </View>
                        ) : sudokuState.completed ? (
                            <View style={{ alignItems: "center", width: "100%" }}>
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
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 28, color: colors.black, textAlign: "center" }}>
                                        YOU SOLVED ALL {sudokuState.puzzlesTotal} PUZZLES!
                                    </Text>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.black + "80", textAlign: "center", marginTop: 4 }}>
                                        WAITING FOR OPPONENT TO FINISH... ⏳
                                    </Text>
                                </Animated.View>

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
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 18, color: colors.green, textAlign: "center", marginBottom: spacing.md, letterSpacing: 1 }}>
                                        🤝 LIVE SCORE CHECK
                                    </Text>
                                    <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.sm }}>
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 15, color: colors.green }}>
                                            YOU (DONE ✅)
                                        </Text>
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 15, color: colors.white }}>
                                            {score} PTS
                                        </Text>
                                    </View>
                                    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 15, color: colors.purple }}>
                                            {oppDisplayedName} (SOLVING... 🧠)
                                        </Text>
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 15, color: colors.white }}>
                                            {oppDisplayedScore} PTS
                                        </Text>
                                    </View>
                                </View>
                            </View>
                        ) : (
                            <View style={{ width: "100%", maxWidth: 360, alignItems: "center" }}>
                                <View
                                    style={{
                                        backgroundColor: colors.green,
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
                                        {`PUZZLE ${sudokuState.puzzleIndex + 1}/${sudokuState.puzzlesTotal}`}
                                    </Text>
                                </View>

                                <View
                                    style={{
                                        width: "100%",
                                        backgroundColor: colors.white,
                                        borderWidth: layout.cardBorderWidth,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.xl,
                                        overflow: "hidden",
                                        shadowColor: colors.black,
                                        shadowOffset: { width: 5, height: 5 },
                                        shadowOpacity: 1,
                                        shadowRadius: 0,
                                        elevation: 4,
                                    }}
                                >
                                    {[0, 1, 2, 3].map((row) => (
                                        <View key={row} style={{ flexDirection: "row" }}>
                                            {[0, 1, 2, 3].map((col) => {
                                                const cellIndex = row * 4 + col;
                                                const given = sudokuState.givens[cellIndex] ?? null;
                                                const filled = sudokuState.board[cellIndex] ?? null;
                                                const isSelected = sudokuSelectedCell === cellIndex;
                                                const isWrongFlash = sudokuWrongCell === cellIndex;
                                                const isFlash = sudokuFlashCells.includes(cellIndex);
                                                const disabled = given !== null || filled !== null;
                                                return (
                                                    <TouchableOpacity
                                                        key={cellIndex}
                                                        activeOpacity={0.85}
                                                        disabled={disabled}
                                                        onPress={() => handleSudokuCellPress(cellIndex)}
                                                        style={{
                                                            flex: 1,
                                                            aspectRatio: 1,
                                                            justifyContent: "center",
                                                            alignItems: "center",
                                                            // Givens share the normal cell fill — distinguished only
                                                            // typographically below, never a dark fill.
                                                            backgroundColor: isFlash
                                                                ? colors.green
                                                                : isWrongFlash
                                                                  ? colors.wrong
                                                                  : isSelected
                                                                    ? colors.yellow
                                                                    : colors.white,
                                                            borderRightWidth: col === 1 ? 3 : 1,
                                                            borderBottomWidth: row === 1 ? 3 : 1,
                                                            borderColor: colors.black,
                                                        }}
                                                    >
                                                        <Text
                                                            style={{
                                                                fontFamily: "Anton_400Regular",
                                                                fontSize: 36,
                                                                lineHeight: 40,
                                                                // Givens: same white cell, muted bold text.
                                                                // Player-filled and selected digits stay full black.
                                                                color:
                                                                    given !== null
                                                                        ? colors.black + "99"
                                                                        : colors.black,
                                                                fontWeight: given !== null ? "700" : "400",
                                                            }}
                                                        >
                                                            {filled ?? given ?? ""}
                                                        </Text>
                                                    </TouchableOpacity>
                                                );
                                            })}
                                        </View>
                                    ))}
                                </View>

                                <View style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg, width: "100%" }}>
                                    {[1, 2, 3, 4].map((n) => (
                                        <TouchableOpacity
                                            key={n}
                                            activeOpacity={0.85}
                                            disabled={sudokuSelectedCell === null}
                                            onPress={() => handleSudokuNumberPress(n)}
                                            style={{
                                                flex: 1,
                                                paddingVertical: spacing.md,
                                                backgroundColor: sudokuSelectedCell === null ? colors.offwhite : colors.purple,
                                                borderWidth: layout.cardBorderWidth,
                                                borderColor: colors.black,
                                                borderRadius: layout.borderRadius.lg,
                                                alignItems: "center",
                                                shadowColor: colors.black,
                                                shadowOffset: { width: 3, height: 3 },
                                                shadowOpacity: sudokuSelectedCell === null ? 0 : 1,
                                                shadowRadius: 0,
                                                elevation: sudokuSelectedCell === null ? 0 : 2,
                                            }}
                                        >
                                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 30, color: colors.black }}>
                                                {n}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>

                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 12, color: colors.black + "70", marginTop: spacing.md, textAlign: "center" }}>
                                    TAP A CELL, THEN A NUMBER · ROW OR BOX = +25
                                </Text>
                            </View>
                        )}
                    </View>
                ) : activeGameType === "unblock" ? (
                    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingBottom: spacing.xl }}>
                        {!unblockState ? (
                            <View
                                style={{
                                    backgroundColor: colors.white,
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    borderRadius: layout.borderRadius.xl,
                                    paddingVertical: spacing.xl,
                                    paddingHorizontal: spacing.md,
                                    width: "100%",
                                    minHeight: winHeight < 700 ? 120 : 180,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    gap: spacing.md,
                                }}
                            >
                                <ActivityIndicator size="large" color={colors.black} />
                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 22, color: colors.black, textAlign: "center" }}>
                                    LOADING PUZZLE...
                                </Text>
                            </View>
                        ) : unblockState.completed ? (
                            <View style={{ alignItems: "center", width: "100%" }}>
                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 28, color: colors.white, textAlign: "center" }}>
                                    🏁 YOU SOLVED ALL {unblockState.puzzlesTotal} PUZZLES!
                                </Text>
                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.white + "80", textAlign: "center", marginTop: 4 }}>
                                    WAITING FOR OPPONENT TO FINISH... ⏳
                                </Text>
                            </View>
                        ) : (
                            <View style={{ width: "100%", maxWidth: 400, alignItems: "center" }}>
                                <View
                                    style={{
                                        backgroundColor: colors.wrong,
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
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 20, color: colors.white, textAlign: "center" }}>
                                        {`PUZZLE ${unblockState.puzzleIndex + 1}/${unblockState.puzzlesTotal} · PAR ${unblockState.optimalMoves}`}
                                    </Text>
                                </View>

                                <UnblockBoard
                                    blocks={unblockState.blocks}
                                    cellSize={Math.min(352, winWidth - 80) / 6}
                                    disabled={phase !== "playing" || unblockFlash}
                                    hintBlockId={unblockHint?.blockId ?? null}
                                    hintArrow={unblockHint?.arrow ?? null}
                                    solvedFlash={unblockFlash}
                                    onMove={handleUnblockMove}
                                />

                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.white, marginTop: spacing.md, textAlign: "center" }}>
                                    {`MOVES ${unblockState.puzzleMoves} · TOTAL ${unblockState.adjustedMoves}`}
                                </Text>
                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.purple, marginTop: 4, textAlign: "center" }}>
                                    {`⚡ ${oppDisplayedName.toUpperCase()}: ${oppUnblock.solved}/${unblockState.puzzlesTotal} SOLVED · ${oppUnblock.adjusted} MOVES`}
                                </Text>

                                <View style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.md, width: "100%" }}>
                                    <TouchableOpacity
                                        activeOpacity={0.85}
                                        onPress={handleUnblockUndo}
                                        style={{
                                            flex: 1,
                                            paddingVertical: spacing.sm,
                                            backgroundColor: colors.blue,
                                            borderWidth: layout.cardBorderWidth,
                                            borderColor: colors.black,
                                            borderRadius: layout.borderRadius.lg,
                                            alignItems: "center",
                                            shadowColor: colors.black,
                                            shadowOffset: { width: 3, height: 3 },
                                            shadowOpacity: 1,
                                            shadowRadius: 0,
                                            elevation: 3,
                                        }}
                                    >
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.black }}>
                                            ↩ UNDO
                                        </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        activeOpacity={0.85}
                                        onPress={handleUnblockHint}
                                        disabled={unblockState.hintsUsed >= UNBLOCK_HINTS_PER_PUZZLE}
                                        style={{
                                            flex: 1,
                                            paddingVertical: spacing.sm,
                                            backgroundColor: unblockState.hintsUsed >= UNBLOCK_HINTS_PER_PUZZLE ? colors.offwhite : colors.yellow,
                                            borderWidth: layout.cardBorderWidth,
                                            borderColor: colors.black,
                                            borderRadius: layout.borderRadius.lg,
                                            alignItems: "center",
                                            shadowColor: colors.black,
                                            shadowOffset: { width: 3, height: 3 },
                                            shadowOpacity: unblockState.hintsUsed >= UNBLOCK_HINTS_PER_PUZZLE ? 0 : 1,
                                            shadowRadius: 0,
                                            elevation: unblockState.hintsUsed >= UNBLOCK_HINTS_PER_PUZZLE ? 0 : 3,
                                        }}
                                    >
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.black }}>
                                            {`💡 HINT ${UNBLOCK_HINTS_PER_PUZZLE - unblockState.hintsUsed}`}
                                        </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        activeOpacity={0.85}
                                        onPress={handleUnblockRestart}
                                        style={{
                                            flex: 1,
                                            paddingVertical: spacing.sm,
                                            backgroundColor: colors.orange,
                                            borderWidth: layout.cardBorderWidth,
                                            borderColor: colors.black,
                                            borderRadius: layout.borderRadius.lg,
                                            alignItems: "center",
                                            shadowColor: colors.black,
                                            shadowOffset: { width: 3, height: 3 },
                                            shadowOpacity: 1,
                                            shadowRadius: 0,
                                            elevation: 3,
                                        }}
                                    >
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.black }}>
                                            ⟳ RESTART
                                        </Text>
                                    </TouchableOpacity>
                                </View>

                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 12, color: colors.white + "90", marginTop: spacing.md, textAlign: "center" }}>
                                    DRAG BLOCKS · SLIDE THE RED BLOCK OUT THE › EXIT · HINT = +5 MOVES
                                </Text>
                            </View>
                        )}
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
                                minHeight: winHeight < 700 ? 120 : 180,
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
                                        minHeight: winHeight < 700 ? 120 : 180,
                                        justifyContent: "center",
                                        alignItems: "center",
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize:
                                                activeGameType === "flags"
                                                    ? Math.min(96, winWidth * 0.3)
                                                    : activeGameType === "quiz"
                                                      ? winWidth < 360
                                                          ? 20
                                                          : 24
                                                      : Math.min(64, winWidth * 0.2),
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
                                marginBottom: winHeight < 700 ? spacing.lg : spacing.xxxl,
                            }}
                        >
                            {currentQuestion.options.map((option, i) => {
                                // Instant local flash: correct paints green,
                                // a wrong pick paints red, the rest dim.
                                let state: "default" | "selected" | "correct" | "wrong" | "disabled" = "default";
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
                                } else if (selectedOption !== null) {
                                    state = matchesOption(option, selectedOption) ? "selected" : "disabled";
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
