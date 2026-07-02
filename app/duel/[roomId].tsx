import { useEffect, useState, useCallback, useRef } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Modal, ScrollView, ActivityIndicator } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { db } from "@/lib/db";
import { generateQuestion, roomIdToSeed } from "@/lib/math";
import type { MathQuestion } from "@/lib/math";
import { quizCache } from "@/lib/quizCache";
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
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton, AnswerButton } from "../../components/Button";

const DUEL_DURATION = 60; // seconds
const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL || "http://localhost:8787";

type GamePhase = "countdown" | "playing" | "finished";

export default function DuelScreen() {
    const { roomId, name, startedAt, gameType, isHost, questionCount } = useLocalSearchParams<{
        roomId: string;
        name: string;
        startedAt: string;
        gameType?: string;
        isHost?: string;
        questionCount?: string;
    }>();
    const router = useRouter();

    const room = db.room("duel", roomId!);

    // Profiles & Stats Tracking
    const [profileId, setProfileId] = useState<string | null>(null);
    const [statsRecorded, setStatsRecorded] = useState(false);
    const statsRecordedRef = useRef(false);
    const [rematchCount, setRematchCount] = useState(0);

    // Reactive starting time state for rematch compatibility
    const [startTimeState, setStartTimeState] = useState(Number(startedAt));

    // Game state
    const [phase, setPhase] = useState<GamePhase>("countdown");
    const [countdownValue, setCountdownValue] = useState(3);
    const [timeLeft, setTimeLeft] = useState(DUEL_DURATION);
    const [questionIndex, setQuestionIndex] = useState(0);
    const [score, setScore] = useState(0);
    const [questionsAnswered, setQuestionsAnswered] = useState(0);
    const [pullCount, setPullCount] = useState(0);
    const [streak, setStreak] = useState(0);
    const [feedbackColor, setFeedbackColor] = useState<"correct" | "wrong" | null>(null);
    const [selectedOption, setSelectedOption] = useState<number | string | null>(null);
    const [correctOption, setCorrectOption] = useState<number | string | null>(null);

    // For AI Quiz Mode
    const [questionsList, setQuestionsList] = useState<any[]>(() =>
        gameType === "quiz" ? quizCache.getQuestions() : []
    );
    const [quizTopic, setQuizTopic] = useState(() =>
        gameType === "quiz" ? quizCache.getTopic() : ""
    );
    const totalQuestions = gameType === "quiz" ? (Number(questionCount) || (questionsList.length > 0 ? questionsList.length : 15)) : 999;
    const [isFetchingMore, setIsFetchingMore] = useState(false);
    const [isGeneratingRematch, setIsGeneratingRematch] = useState(false);
    const [playingStartTime, setPlayingStartTime] = useState<number | null>(null);

    // Track when playing phase starts
    useEffect(() => {
        if (phase === "playing") {
            setPlayingStartTime(Date.now());
        } else {
            setPlayingStartTime(null);
        }
    }, [phase]);



    const [currentQuestion, setCurrentQuestion] = useState<any>(() => {
        if (gameType === "quiz") {
            const cached = quizCache.getQuestions();
            return cached[0] || { expression: "Loading...", options: ["", "", "", ""], answer: "" };
        }
        return generateQuestion(0, roomIdToSeed(roomId!));
    });

    // 1. Initial Profile Load
    useEffect(() => {
        const loadProfileId = async () => {
            const pId = await AsyncStorage.getItem("profileId");
            if (pId) {
                setProfileId(pId);
                // Update player status to in-game
                db.transact([
                    db.tx.profiles[pId].update({
                        status: "in-game",
                        lastActiveAt: Date.now()
                    })
                ]);
            }
        };
        loadProfileId();
    }, []);

    // Query our profile to read current wins/losses for stats recording
    const { data: myProfileData } = db.useQuery(
        profileId ? { profiles: { $: { where: { id: profileId } } } } : null
    );
    const myProfile = myProfileData?.profiles?.[0];

    // Reset player status to idle on leave
    useEffect(() => {
        return () => {
            if (profileId) {
                db.transact([
                    db.tx.profiles[profileId].update({
                        status: "idle",
                        lastActiveAt: Date.now()
                    })
                ]);
            }
        };
    }, [profileId]);

    // Presence
    const { user: myPresence, peers, publishPresence } = db.rooms.usePresence(room, {
        initialPresence: {
            name: name || "Player",
            score: 0,
            isReady: true,
            currentAnswer: null,
            questionsAnswered: 0,
            rematchRequested: false,
            pullCount: 0,
        },
    });

    const peerEntries = Object.entries(peers);
    const opponent = peerEntries[0]?.[1];

    // Calculate dynamic question consumption speed and buffer
    const elapsedSeconds = playingStartTime ? (Date.now() - playingStartTime) / 1000 : 0;
    const mySpeed = questionsAnswered > 0 ? elapsedSeconds / questionsAnswered : 3.0;
    const opponentSpeed = (opponent?.questionsAnswered && opponent.questionsAnswered > 0) 
        ? elapsedSeconds / opponent.questionsAnswered 
        : 3.0;
    const fastestSpeed = Math.min(mySpeed, opponentSpeed);
    // Cap buffer between 8 (min) and 25 (max). Buffer is based on 15s to cover the backend API 10s delay.
    const dynamicBuffer = Math.max(8, Math.min(25, Math.ceil(15 / Math.max(0.5, fastestSpeed))));

    const [lastOpponentName, setLastOpponentName] = useState<string | null>(null);
    const [lastOpponentScore, setLastOpponentScore] = useState<number | null>(null);
    const [lastOpponentPullCount, setLastOpponentPullCount] = useState<number | null>(null);

    // Sync last known opponent details
    useEffect(() => {
        if (opponent) {
            if (opponent.name) {
                setLastOpponentName(opponent.name);
            }
            if (typeof opponent.score === "number") {
                setLastOpponentScore(opponent.score);
            }
            if (typeof opponent.pullCount === "number") {
                setLastOpponentPullCount(opponent.pullCount);
            }
        }
    }, [opponent]);

    const opponentPullCount = opponent?.pullCount ?? lastOpponentPullCount ?? 0;
    const netRopePosition = pullCount - opponentPullCount;
    const TUG_WIN_THRESHOLD = 5;

    // Publish start game trigger for rematch
    const publishStartGame = db.rooms.usePublishTopic(room, "startGame");

    // Helper to reset and start a new game (rematch)
    const handleStartNewGame = useCallback((data: { startedAt: number; rematchCount?: number; gameType?: string; quizTopic?: string; questions?: any[] }) => {
        // Reset rematch requested presence
        publishPresence({ rematchRequested: false, score: 0, questionsAnswered: 0, pullCount: 0 });

        // Increment rematch count
        const newRematchCount = data.rematchCount || 1;
        setRematchCount(newRematchCount);

        // Reset game variables
        setCountdownValue(3);
        setTimeLeft(DUEL_DURATION);
        setQuestionIndex(0);
        setScore(0);
        setQuestionsAnswered(0);
        setPullCount(0);
        setStreak(0);
        setFeedbackColor(null);
        setSelectedOption(null);
        setCorrectOption(null);
        setStatsRecorded(false);
        statsRecordedRef.current = false;

        // Update starting time state
        setStartTimeState(data.startedAt);

        // Generate new first question
        const activeGameType = data.gameType || gameType;
        if (activeGameType === "quiz") {
            const qs = data.questions || quizCache.getQuestions();
            setQuestionsList(qs);
            if (data.quizTopic) {
                setQuizTopic(data.quizTopic);
            }
            setCurrentQuestion(qs[0] || { expression: "Loading...", options: ["", "", "", ""], answer: "" });
        } else {
            const newSeed = roomIdToSeed(roomId! + "_" + newRematchCount);
            setCurrentQuestion(generateQuestion(0, newSeed));
        }

        // Start countdown
        setPhase("countdown");
    }, [roomId, publishPresence, gameType]);

    // 2. Listen to Rematch / Game Restarts
    db.rooms.useTopicEffect(room, "startGame", (data) => {
        if (data.gameType === "quiz" && data.questions) {
            quizCache.setQuestions(data.questions);
            if (data.quizTopic) {
                quizCache.setTopic(data.quizTopic);
            }
        }
        handleStartNewGame(data);
    });

    const publishMoreQuestions = db.rooms.usePublishTopic(room, "moreQuestions");

    // Listen to background fetched questions
    db.rooms.useTopicEffect(room, "moreQuestions", (data) => {
        if (data && Array.isArray(data.questions)) {
            setQuestionsList((prev) => [...prev, ...data.questions]);
        }
    });

    // Quiz match completion monitor (Finite set of questions)
    useEffect(() => {
        if (gameType === "quiz" && phase === "playing") {
            const myFinished = questionsAnswered >= totalQuestions;
            const oppFinished = !opponent || (typeof opponent.questionsAnswered === "number" && opponent.questionsAnswered >= totalQuestions);

            if (myFinished && oppFinished) {
                setPhase("finished");
            }
        }
    }, [gameType, phase, questionsAnswered, opponent?.questionsAnswered, totalQuestions, opponent]);

    // Animations
    const questionScale = useSharedValue(1);
    const scorePopScale = useSharedValue(1);

    // Countdown Timer Effect
    useEffect(() => {
        const now = Date.now();
        const diff = startTimeState - now;

        if (diff <= 0) {
            setPhase("playing");
            return;
        }

        const interval = setInterval(() => {
            const remaining = Math.ceil((startTimeState - Date.now()) / 1000);
            if (remaining <= 0) {
                setPhase("playing");
                clearInterval(interval);
            } else {
                setCountdownValue(remaining);
            }
        }, 100);

        return () => clearInterval(interval);
    }, [startTimeState]);

    // Game Timer Effect
    useEffect(() => {
        if (phase !== "playing") return;

        const gameEndTime = startTimeState + DUEL_DURATION * 1000;

        const interval = setInterval(() => {
            const remaining = Math.max(
                0,
                Math.ceil((gameEndTime - Date.now()) / 1000)
            );
            setTimeLeft(remaining);
            if (remaining <= 0) {
                setPhase("finished");
                clearInterval(interval);
            }
        }, 100);

        return () => clearInterval(interval);
    }, [phase, startTimeState]);

    // Shared value for visual rope position
    const ropePositionShared = useSharedValue(0);

    useEffect(() => {
        if (gameType === "tug") {
            ropePositionShared.value = withTiming(netRopePosition, { duration: 400 });
        }
    }, [netRopePosition, gameType]);

    const animatedRopeStyle = useAnimatedStyle(() => {
        const leftOffset = 50 - (ropePositionShared.value / 5) * 35;
        return {
            left: `${leftOffset}%`,
        };
    });

    // Tug of War win condition monitor
    useEffect(() => {
        if (gameType === "tug" && phase === "playing") {
            if (netRopePosition >= TUG_WIN_THRESHOLD) {
                setPhase("finished");
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } else if (netRopePosition <= -TUG_WIN_THRESHOLD) {
                setPhase("finished");
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            }
        }
    }, [netRopePosition, phase, gameType]);

    // Sync score and questions answered to presence
    useEffect(() => {
        if (phase === "playing" || phase === "finished") {
            publishPresence({ score, questionsAnswered, pullCount });
        }
    }, [score, questionsAnswered, pullCount, phase]);

    // 3. Stats Recording on Match Completion
    useEffect(() => {
        if (phase === "finished" && profileId && !statsRecorded && !statsRecordedRef.current && myProfile) {
            setStatsRecorded(true);
            statsRecordedRef.current = true;

            let won = false;
            let tied = false;

            if (gameType === "tug") {
                won = netRopePosition >= TUG_WIN_THRESHOLD;
                tied = false;
            } else {
                const opponentScore = opponent?.score ?? 0;
                won = score > opponentScore;
                tied = score === opponentScore;
            }

            const updates: any = {};

            if (!tied) {
                if (won) {
                    updates.wins = (myProfile.wins || 0) + 1;
                } else {
                    updates.losses = (myProfile.losses || 0) + 1;
                }
            }

            // --- STREAK UPDATE LOGIC ---
            const getLocalDateString = () => {
                const d = new Date();
                const year = d.getFullYear();
                const month = String(d.getMonth() + 1).padStart(2, "0");
                const day = String(d.getDate()).padStart(2, "0");
                return `${year}-${month}-${day}`;
            };

            const getYesterdayDateString = () => {
                const d = new Date();
                d.setDate(d.getDate() - 1);
                const year = d.getFullYear();
                const month = String(d.getMonth() + 1).padStart(2, "0");
                const day = String(d.getDate()).padStart(2, "0");
                return `${year}-${month}-${day}`;
            };

            const todayStr = getLocalDateString();
            const yesterdayStr = getYesterdayDateString();

            const oldStreakDaysStr = myProfile.streakDays || "";
            const oldStreakDaysList = oldStreakDaysStr ? oldStreakDaysStr.split(",") : [];

            if (!oldStreakDaysList.includes(todayStr)) {
                let newStreakCount = 1;
                if (oldStreakDaysList.includes(yesterdayStr)) {
                    newStreakCount = (myProfile.streakCount || 0) + 1;
                }
                const updatedStreakDaysList = [todayStr, ...oldStreakDaysList]
                    .filter((v, i, self) => self.indexOf(v) === i)
                    .slice(0, 100);

                updates.streakCount = newStreakCount;
                updates.lastGamePlayedAt = Date.now();
                updates.streakDays = updatedStreakDaysList.join(",");

                // Flag the celebration trigger in AsyncStorage
                AsyncStorage.setItem("triggerStreakCelebration", "true").catch((err) => {
                    console.error("Failed to set streak celebration flag", err);
                });
            }

            // Transact all changes at once
            db.transact([
                db.tx.profiles[profileId].update(updates),
            ]);
        }
    }, [phase, profileId, statsRecorded, myProfile, score, opponent?.score, gameType, netRopePosition]);

    const handleAnswer = useCallback(
        (selectedAnswer: number | string) => {
            if (phase !== "playing") return;
            if (selectedOption !== null) return; // Prevent multiple clicks

            const currentSeed = roomIdToSeed(roomId! + (rematchCount > 0 ? "_" + rematchCount : ""));
            const isCorrect = selectedAnswer === currentQuestion.answer;
            setSelectedOption(selectedAnswer);
            setCorrectOption(currentQuestion.answer);

            if (isCorrect) {
                const streakBonus = streak >= 5 ? 3 : streak >= 3 ? 2 : 1;
                const points = 10 * streakBonus;
                setScore((s) => s + points);
                setStreak((s) => s + 1);
                setFeedbackColor("correct");
                if (gameType === "tug") {
                    setPullCount((p) => p + 1);
                }

                // Haptic
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

                // Score pop animation
                scorePopScale.value = withSequence(
                    withTiming(1.2, { duration: 150 }),
                    withTiming(1, { duration: 150 })
                );
            } else {
                // Wrong answer: deduct 3 points (min 0) and reset streak
                setScore((s) => Math.max(0, s - 3));
                setStreak(0);
                setFeedbackColor("wrong");
                if (gameType === "tug") {
                    setPullCount((p) => Math.max(-15, p - 1));
                }

                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            }

            setQuestionsAnswered((q) => q + 1);

            // Delay before next question to show correct/incorrect state
            setTimeout(() => {
                setFeedbackColor(null);
                setSelectedOption(null);
                setCorrectOption(null);

                // Next question
                const nextIndex = questionIndex + 1;
                setQuestionIndex(nextIndex);
                if (gameType === "quiz") {
                    if (nextIndex < questionsList.length) {
                        setCurrentQuestion(questionsList[nextIndex]);
                    } else {
                        setCurrentQuestion({
                            expression: "Generating next question...",
                            options: ["Loading...", "Loading...", "Loading...", "Loading..."],
                            answer: "Loading..."
                        });
                    }
                } else {
                    setCurrentQuestion(generateQuestion(nextIndex, currentSeed));
                }

                // Question entrance animation
                questionScale.value = withSequence(
                    withTiming(0.9, { duration: 50 }),
                    withTiming(1, { duration: 150 })
                );
            }, 600); // 600ms delay for better animation feel
        },
        [phase, currentQuestion, questionIndex, roomId, streak, selectedOption, rematchCount, gameType, questionsList]
    );

    // Rematch trigger Action
    const handleRequestRematch = async () => {
        publishPresence({ rematchRequested: true });

        // If opponent has already requested, trigger the restart!
        if (opponent && opponent.rematchRequested === true) {
            const newStartTime = Date.now() + 3000;
            const nextRematch = rematchCount + 1;

            if (gameType === "quiz") {
                try {
                    setIsGeneratingRematch(true);
                    publishPresence({ isGeneratingRematch: true });

                    const response = await fetch(`${BACKEND_URL}/api/v1/quiz/generate`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ topic: quizTopic, count: totalQuestions }),
                    });

                    if (!response.ok) {
                        throw new Error("Failed to generate rematch questions");
                    }

                    const result = await response.json();
                    if (result.ok && Array.isArray(result.questions)) {
                        quizCache.setQuestions(result.questions);
                        
                        const eventData = {
                            startedAt: Date.now() + 3000,
                            rematchCount: nextRematch,
                            gameType: "quiz",
                            quizTopic: quizTopic,
                            questions: result.questions,
                            questionCount: totalQuestions,
                        };

                        publishPresence({ isGeneratingRematch: false, rematchRequested: false });
                        publishStartGame(eventData);
                        handleStartNewGame(eventData);
                    } else {
                        throw new Error("Invalid response format");
                    }
                } catch (error) {
                    console.error("Error generating rematch questions:", error);
                    alert("Could not generate rematch questions. Please try again.");
                    setIsGeneratingRematch(false);
                    publishPresence({ isGeneratingRematch: false });
                }
            } else {
                const eventData = {
                    startedAt: newStartTime,
                    rematchCount: nextRematch,
                };
                publishStartGame(eventData);
                handleStartNewGame(eventData);
            }
        }
    };

    const handleDeclineRematch = () => {
        publishPresence({ rematchRequested: "declined" });
    };

    const scoreStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scorePopScale.value }],
    }));

    const questionAnimStyle = useAnimatedStyle(() => ({
        transform: [{ scale: questionScale.value }],
    }));

    // Safely fallback to FadeInUp if ZoomIn is not defined at runtime (e.g. on web)
    const zoomInEntering300 = (typeof ZoomIn !== "undefined" && ZoomIn)
        ? ZoomIn.duration(300)
        : FadeInUp.duration(300);

    const isOpponentGeneratingRematch = opponent?.isGeneratingRematch === true;
    const generatingRematch = isGeneratingRematch || isOpponentGeneratingRematch;

    if (generatingRematch) {
        return (
            <View style={{ flex: 1, backgroundColor: colors.bgBlack, justifyContent: "center", alignItems: "center", padding: spacing.xl }}>
                <ActivityIndicator size="large" color={colors.blue} />
                <Text style={{ fontFamily: 'Anton_400Regular', color: colors.blue, fontSize: 28, marginTop: 24, textAlign: 'center' }}>
                    GENERATING REMATCH... 🧠
                </Text>
                <Text style={{ fontFamily: 'Anton_400Regular', color: colors.white, fontSize: 18, marginTop: 12, textAlign: 'center' }}>
                    Fetching new questions for "{quizTopic}"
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
            </View>
        );
    }

    // ── FINISHED SCREEN ──
    if (phase === "finished") {
        let won = false;
        let tied = false;

        if (gameType === "tug") {
            won = netRopePosition >= TUG_WIN_THRESHOLD;
            tied = false;
        } else {
            const opponentScore = lastOpponentScore ?? opponent?.score ?? 0;
            won = score > opponentScore;
            tied = score === opponentScore;
        }

        const opponentScore = lastOpponentScore ?? opponent?.score ?? 0;
        const statusEmoji = tied ? "🤝" : won ? "🏆" : "💥";
        const statusTitle = tied ? "IT'S A TIE!" : won ? "YOU WON!" : "NICE TRY!";
        const statusColor = tied ? colors.purple : won ? colors.green : colors.orange;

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
                    <View style={{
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
                    }}>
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
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.green, justifyContent: "center", alignItems: "center", borderWidth: layout.cardBorderWidth, borderColor: colors.black, flexShrink: 0 }}>
                                <Text style={{ fontSize: 24, fontFamily: "Anton_400Regular", color: colors.black }}>{name?.charAt(0).toUpperCase() || "P"}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: colors.black, fontSize: 22, fontFamily: "Anton_400Regular" }} numberOfLines={1} ellipsizeMode="tail">{name}</Text>
                            </View>
                        </View>
                        {gameType === "tug" ? (
                            won ? <Text style={{ fontSize: 36 }}>👑</Text> : null
                        ) : (
                            <Text style={{ color: colors.black, fontSize: 44, fontFamily: "Anton_400Regular", flexShrink: 0 }}>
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
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.purple, justifyContent: "center", alignItems: "center", borderWidth: layout.cardBorderWidth, borderColor: colors.black, flexShrink: 0 }}>
                                <Text style={{ fontSize: 24, fontFamily: "Anton_400Regular", color: colors.black }}>{(lastOpponentName || opponent?.name || "O").charAt(0).toUpperCase()}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: colors.black, fontSize: 22, fontFamily: "Anton_400Regular" }} numberOfLines={1} ellipsizeMode="tail">{lastOpponentName || opponent?.name || "OPPONENT"}</Text>
                            </View>
                        </View>
                        {gameType === "tug" ? (
                            (!won && !tied) ? <Text style={{ fontSize: 36 }}>👑</Text> : null
                        ) : (
                            <Text style={{ color: colors.black, fontSize: 44, fontFamily: "Anton_400Regular", flexShrink: 0 }}>
                                {opponentScore}
                            </Text>
                        )}
                    </View>
                </Animated.View>

                {/* Game actions: Rematch and Quit */}
                <Animated.View
                    entering={FadeInUp.delay(500).duration(400)}
                    style={{ width: "100%", maxWidth: 340, marginTop: spacing.xxl, gap: spacing.sm }}
                >
                    {/* Rematch action */}
                    {(() => {
                        const myRequest = myPresence?.rematchRequested;
                        const oppRequest = opponent?.rematchRequested;

                        // Check if opponent is completely gone
                        if (!opponent) {
                            return (
                                <View style={{ gap: spacing.sm, width: "100%" }}>
                                    <View style={[styles.declinedStateContainer, { backgroundColor: colors.wrong }]}>
                                        <Text style={styles.declinedStateText}>👋 OPPONENT LEFT THE MATCH</Text>
                                    </View>
                                    <View style={{ alignItems: "center", paddingVertical: spacing.xs }}>
                                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.white + "80", textAlign: "center" }}>
                                            YOU CANNOT REQUEST A REMATCH AS THEY HAVE ALREADY LEFT
                                        </Text>
                                    </View>
                                </View>
                            );
                        }

                        if (oppRequest === "declined" || myRequest === "declined") {
                            return (
                                <View style={styles.declinedStateContainer}>
                                    <Text style={styles.declinedStateText}>❌ REMATCH DECLINED</Text>
                                </View>
                            );
                        }
                        if (myRequest && !oppRequest) {
                            return (
                                <View style={styles.rematchStateContainer}>
                                    <Text style={styles.rematchStateText}>⏳ WAITING FOR OPPONENT...</Text>
                                </View>
                            );
                        }
                        if (oppRequest === true && !myRequest) {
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
                    visible={!!(opponent?.rematchRequested === true && !myPresence?.rematchRequested)}
                    transparent={true}
                    animationType="fade"
                >
                    <View style={styles.challengeModalContainer}>
                        <View style={styles.challengeCard}>
                            <Text style={styles.challengeIcon}>⚡</Text>
                            <Text style={styles.challengeTitle}>REMATCH!</Text>
                            <Text style={styles.challengeMsg}>
                                {opponent?.name || "Your opponent"} wants a rematch! Do you accept?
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
                    {/* Points & Timer Row */}
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Animated.View style={[scoreStyle, { flex: 1 }]}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 40, color: colors.black, lineHeight: 40 }}>
                                {gameType === "tug" ? pullCount : score}
                            </Text>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "60", marginTop: -2 }}>
                                {gameType === "tug" ? "PULLS" : "POINTS"}
                            </Text>
                        </Animated.View>
                        
                        <View style={{ flex: 1, alignItems: "center" }}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 28, color: timeLeft <= 5 ? colors.wrong : colors.black, lineHeight: 28 }}>
                                {gameType === "tug" ? "🪢 TUG" : timeLeft}
                            </Text>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "60", marginTop: -2 }}>
                                {gameType === "tug" ? "MODE" : "TIME LEFT"}
                            </Text>
                        </View>
                        
                        <View style={{ flex: 1, alignItems: "flex-end" }}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 40, color: colors.black, lineHeight: 40 }}>
                                {gameType === "tug" ? opponentPullCount : (opponent?.score ?? 0)}
                            </Text>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "60", marginTop: -2 }}>
                                {gameType === "tug" ? "PULLS" : "POINTS"}
                            </Text>
                        </View>
                    </View>

                    {/* Names Row (Fully Visible, Wraps to 2 lines instead of truncating) */}
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginTop: spacing.xs }}>
                        <View style={{ flex: 1.2 }}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black }} numberOfLines={2}>
                                {(name || "You")}
                            </Text>
                        </View>
                        <View style={{ flex: 0.6 }} />
                        <View style={{ flex: 1.2, alignItems: "flex-end" }}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black, textAlign: "right" }} numberOfLines={2}>
                                {(opponent?.name || "Opponent")}
                            </Text>
                        </View>
                    </View>
                </View>

                {/* Tug of War Visual Rope Component */}
                {gameType === "tug" && (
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

                {/* Waiting Screen (When user finished all finite questions ahead of opponent) */}
                {gameType === "quiz" && questionsAnswered >= totalQuestions ? (
                    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingVertical: spacing.md }}>
                        {/* Animated Finish Banner */}
                        <Animated.View entering={zoomInEntering300} style={{ alignItems: "center", marginBottom: spacing.xl }}>
                            <View style={{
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
                            }}>
                                <Text style={{ fontSize: 36 }}>🏁</Text>
                            </View>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 28, color: colors.black, textAlign: "center" }}>
                                YOU COMPLETED ALL QUESTIONS!
                            </Text>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.black + "80", textAlign: "center", marginTop: 4 }}>
                                WAITING FOR OPPONENT TO FINISH... ⏳
                            </Text>
                        </Animated.View>

                        {/* Live Duel Race Track Card */}
                        <View style={{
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
                        }}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 18, color: colors.green, textAlign: "center", marginBottom: spacing.md, letterSpacing: 1 }}>
                                🏎️ LIVE QUIZ RACE TRACK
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
                                <View style={{
                                    height: 20,
                                    backgroundColor: colors.white + "20",
                                    borderRadius: layout.borderRadius.pill,
                                    borderWidth: 2,
                                    borderColor: colors.white,
                                    overflow: "hidden",
                                    position: "relative",
                                }}>
                                    <View style={{
                                        height: "100%",
                                        width: `${Math.min(100, (questionsAnswered / totalQuestions) * 100)}%`,
                                        backgroundColor: colors.green,
                                    }} />
                                </View>
                            </View>

                            {/* Lane 2: OPPONENT */}
                            <View>
                                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.purple }}>
                                        {opponent?.name || "OPPONENT"} {((opponent?.questionsAnswered ?? 0) >= totalQuestions) ? "(FINISHED ✅)" : "(SOLVING... 🧠)"}
                                    </Text>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.white }}>
                                        {opponent?.questionsAnswered ?? 0} / {totalQuestions} Qs ({opponent?.score ?? 0} pts)
                                    </Text>
                                </View>
                                <View style={{
                                    height: 20,
                                    backgroundColor: colors.white + "20",
                                    borderRadius: layout.borderRadius.pill,
                                    borderWidth: 2,
                                    borderColor: colors.white,
                                    overflow: "hidden",
                                    position: "relative",
                                }}>
                                    <View style={{
                                        height: "100%",
                                        width: `${Math.min(100, ((opponent?.questionsAnswered ?? 0) / totalQuestions) * 100)}%`,
                                        backgroundColor: colors.purple,
                                    }} />
                                </View>
                            </View>
                        </View>

                        {/* Live Score Leader Status */}
                        <View style={{ marginTop: spacing.xl, backgroundColor: colors.white, borderWidth: layout.cardBorderWidth, borderColor: colors.black, borderRadius: layout.borderRadius.lg, padding: spacing.md, width: "100%", maxWidth: 400 }}>
                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.black, textAlign: "center" }}>
                                {score > (opponent?.score ?? 0)
                                    ? "🔥 YOU ARE CURRENTLY LEADING IN SCORE!"
                                    : score < (opponent?.score ?? 0)
                                    ? "⚡ OPPONENT HAS MORE POINTS! HANG IN THERE!"
                                    : "🤝 IT'S CURRENTLY A TIE! SO CLOSE!"}
                            </Text>
                        </View>
                    </View>
                ) : (
                    <>
                        {/* Question Card (Centered & Big Font) */}
                        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
                            <Animated.View style={[{ width: '100%' }, questionAnimStyle]}>
                                <View style={{
                                    backgroundColor: colors.white,
                                    borderWidth: layout.cardBorderWidth,
                                    borderColor: colors.black,
                                    borderRadius: layout.borderRadius.xl,
                                    paddingVertical: spacing.xl,
                                    paddingHorizontal: spacing.md,
                                    width: '100%',
                                    minHeight: 180,
                                    justifyContent: 'center',
                                    alignItems: 'center',
                                }}>
                                    <Text style={{
                                        fontFamily: 'Anton_400Regular',
                                        fontSize: gameType === "quiz" ? 24 : 64,
                                        color: colors.black,
                                        textAlign: 'center',
                                        paddingHorizontal: gameType === "quiz" ? spacing.md : 0,
                                    }}>
                                        {currentQuestion.expression}
                                    </Text>
                                </View>
                            </Animated.View>
                        </View>

                        {/* Options Grid */}
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.md, justifyContent: "space-between", marginBottom: spacing.xxxl }}>
                            {currentQuestion.options.map((option: any, i: number) => {
                                let state: "default" | "selected" | "correct" | "wrong" | "disabled" = "default";
                                if (selectedOption !== null) {
                                    if (option === correctOption) {
                                        state = "correct";
                                    } else if (option === selectedOption && option !== correctOption) {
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
                                            disabled={selectedOption !== null}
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
        backgroundColor: "rgba(10, 10, 10, 0.85)",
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
        backgroundColor: "#b58d53",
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
