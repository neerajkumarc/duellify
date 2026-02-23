import { useEffect, useState, useCallback } from "react";
import { View, Text, TouchableOpacity, Vibration, Platform, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { db } from "@/lib/db";
import { generateQuestion, roomIdToSeed } from "@/lib/math";
import type { MathQuestion } from "@/lib/math";
import Animated, {
    FadeInUp,
    FadeOut,
    ZoomIn,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
    withSequence,
    withSpring,
    Easing,
} from "react-native-reanimated";

const DUEL_DURATION = 60; // seconds

type GamePhase = "countdown" | "playing" | "finished";

export default function DuelScreen() {
    const { roomId, name, startedAt } = useLocalSearchParams<{
        roomId: string;
        name: string;
        startedAt: string;
    }>();
    const router = useRouter();

    const room = db.room("duel", roomId!);
    const seed = roomIdToSeed(roomId!);
    const startTime = Number(startedAt);

    // Game state
    const [phase, setPhase] = useState<GamePhase>("countdown");
    const [countdownValue, setCountdownValue] = useState(3);
    const [timeLeft, setTimeLeft] = useState(DUEL_DURATION);
    const [questionIndex, setQuestionIndex] = useState(0);
    const [score, setScore] = useState(0);
    const [questionsAnswered, setQuestionsAnswered] = useState(0);
    const [streak, setStreak] = useState(0);
    const [feedbackColor, setFeedbackColor] = useState<string | null>(null);
    const [selectedOption, setSelectedOption] = useState<number | null>(null);
    const [correctOption, setCorrectOption] = useState<number | null>(null);
    const [currentQuestion, setCurrentQuestion] = useState<MathQuestion>(() =>
        generateQuestion(0, seed)
    );

    // Presence
    const { peers, publishPresence } = db.rooms.usePresence(room, {
        initialPresence: {
            name: name || "Player",
            score: 0,
            isReady: true,
            currentAnswer: null,
            questionsAnswered: 0,
        },
    });

    const peerEntries = Object.entries(peers);
    const opponent = peerEntries[0]?.[1];

    // Animations
    const progressWidth = useSharedValue(100);
    const questionScale = useSharedValue(1);
    const scorePopScale = useSharedValue(1);

    // Countdown
    useEffect(() => {
        const now = Date.now();
        const diff = startTime - now;

        if (diff <= 0) {
            setPhase("playing");
            return;
        }

        const interval = setInterval(() => {
            const remaining = Math.ceil((startTime - Date.now()) / 1000);
            if (remaining <= 0) {
                setPhase("playing");
                clearInterval(interval);
            } else {
                setCountdownValue(remaining);
            }
        }, 100);

        return () => clearInterval(interval);
    }, [startTime]);

    // Game timer
    useEffect(() => {
        if (phase !== "playing") return;

        const gameEndTime = startTime + DUEL_DURATION * 1000;

        // Animate progress bar
        const remainingMs = gameEndTime - Date.now();
        progressWidth.value = withTiming(0, {
            duration: Math.max(0, remainingMs),
            easing: Easing.linear,
        });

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
    }, [phase, startTime]);

    // Publish score to presence
    useEffect(() => {
        if (phase === "playing" || phase === "finished") {
            publishPresence({ score, questionsAnswered });
        }
    }, [score, questionsAnswered, phase]);

    const handleAnswer = useCallback(
        (selectedAnswer: number) => {
            if (phase !== "playing") return;
            if (selectedOption !== null) return; // Prevent multiple clicks

            const isCorrect = selectedAnswer === currentQuestion.answer;
            setSelectedOption(selectedAnswer);
            setCorrectOption(currentQuestion.answer);

            if (isCorrect) {
                const streakBonus = streak >= 5 ? 3 : streak >= 3 ? 2 : 1;
                const points = 10 * streakBonus;
                setScore((s) => s + points);
                setStreak((s) => s + 1);
                setFeedbackColor("#22cc88");

                // Haptic
                if (Platform.OS !== "web") {
                    try {
                        Vibration.vibrate(50);
                    } catch { }
                }

                // Score pop animation
                scorePopScale.value = withSequence(
                    withSpring(1.4, { damping: 4 }),
                    withSpring(1, { damping: 8 })
                );
            } else {
                // Wrong answer: deduct 3 points (min 0) and reset streak
                setScore((s) => Math.max(0, s - 3));
                setStreak(0);
                setFeedbackColor("#ff4444");

                if (Platform.OS !== "web") {
                    try {
                        Vibration.vibrate([0, 100, 50, 100]);
                    } catch { }
                }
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
                setCurrentQuestion(generateQuestion(nextIndex, seed));

                // Question entrance animation
                questionScale.value = withSequence(
                    withTiming(0.9, { duration: 50 }),
                    withSpring(1, { damping: 8 })
                );
            }, 500); // 500ms delay
        },
        [phase, currentQuestion, questionIndex, seed, streak, selectedOption]
    );

    const progressBarStyle = useAnimatedStyle(() => ({
        width: `${progressWidth.value}%`,
    }));

    const scoreStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scorePopScale.value }],
    }));

    const questionAnimStyle = useAnimatedStyle(() => ({
        transform: [{ scale: questionScale.value }],
    }));

    // ── COUNTDOWN SCREEN ──
    if (phase === "countdown") {
        return (
            <View
                style={{
                    flex: 1,
                    backgroundColor: "#000",
                    justifyContent: "center",
                    alignItems: "center",
                }}
            >
                <Animated.View
                    key={countdownValue}
                    entering={ZoomIn.springify()}
                    exiting={FadeOut.duration(200)}
                >
                    <Text
                        style={{
                            fontSize: 120,
                            fontWeight: "900",
                            color: "#22cc88",
                            textAlign: "center",
                        }}
                    >
                        {countdownValue}
                    </Text>
                </Animated.View>
                <Text
                    style={{
                        color: "#71717a",
                        fontSize: 18,
                        fontWeight: "600",
                        marginTop: 16,
                    }}
                >
                    Get Ready...
                </Text>
            </View>
        );
    }

    // ── FINISHED SCREEN ──
    if (phase === "finished") {
        const opponentScore = opponent?.score ?? 0;
        const won = score > opponentScore;
        const tied = score === opponentScore;

        return (
            <View
                style={{
                    flex: 1,
                    backgroundColor: "#000",
                    justifyContent: "center",
                    alignItems: "center",
                    paddingHorizontal: 32,
                }}
            >
                <Animated.View entering={ZoomIn.springify()}>
                    <Text style={{ fontSize: 64, textAlign: "center", marginBottom: 8 }}>
                        {tied ? "🤝" : won ? "🏆" : "😔"}
                    </Text>
                    <Text
                        style={{
                            fontSize: 36,
                            fontWeight: "900",
                            color: tied ? "#f59e0b" : won ? "#22cc88" : "#ef4444",
                            textAlign: "center",
                        }}
                    >
                        {tied ? "It's a Tie!" : won ? "You Won!" : "You Lost!"}
                    </Text>
                </Animated.View>

                {/* Score Cards */}
                <Animated.View
                    entering={FadeInUp.delay(300).springify()}
                    style={{ width: "100%", maxWidth: 340, marginTop: 40, gap: 12 }}
                >
                    {/* Your Score */}
                    <View
                        style={{
                            backgroundColor: "#18181b",
                            borderRadius: 16,
                            padding: 20,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: 1.5,
                            borderColor: won || tied ? "#22cc88" : "#27272a",
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                            <Text style={{ fontSize: 24 }}>🧑</Text>
                            <View>
                                <Text style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>{name}</Text>
                                <Text style={{ color: "#71717a", fontSize: 12 }}>{questionsAnswered} questions</Text>
                            </View>
                        </View>
                        <Text style={{ color: "#fff", fontSize: 32, fontWeight: "900" }}>{score}</Text>
                    </View>

                    {/* Opponent Score */}
                    <View
                        style={{
                            backgroundColor: "#18181b",
                            borderRadius: 16,
                            padding: 20,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: 1.5,
                            borderColor: !won && !tied ? "#ef4444" : "#27272a",
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                            <Text style={{ fontSize: 24 }}>👤</Text>
                            <View>
                                <Text style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>{opponent?.name || "Opponent"}</Text>
                                <Text style={{ color: "#71717a", fontSize: 12 }}>{opponent?.questionsAnswered ?? 0} questions</Text>
                            </View>
                        </View>
                        <Text style={{ color: "#fff", fontSize: 32, fontWeight: "900" }}>{opponentScore}</Text>
                    </View>
                </Animated.View>

                {/* Go  back */}
                <Animated.View
                    entering={FadeInUp.delay(600).springify()}
                    style={{ width: "100%", maxWidth: 340, marginTop: 32 }}
                >
                    <TouchableOpacity onPress={() => router.replace("/")} activeOpacity={0.85}>
                        <View
                            style={{
                                backgroundColor: "#22cc88",
                                borderRadius: 16,
                                paddingVertical: 18,
                                alignItems: "center",
                                shadowColor: "#22cc88",
                                shadowOffset: { width: 0, height: 8 },
                                shadowOpacity: 0.3,
                                shadowRadius: 16,
                                elevation: 8,
                            }}
                        >
                            <Text style={{ color: "#fff", fontSize: 18, fontWeight: "700" }}>⬅️ Go Back</Text>
                        </View>
                    </TouchableOpacity>
                </Animated.View>
            </View>
        );
    }

    // ── PLAYING SCREEN ──
    const isUrgent = timeLeft <= 10;

    // Format time as M:SS
    const formatTime = (secs: number) => {
        const mins = Math.floor(secs / 60);
        const remainder = secs % 60;
        return `${mins}:${remainder.toString().padStart(2, "0")}`;
    };

    return (
        <View
            style={{
                flex: 1,
                backgroundColor: "#09090b", // Plain dark background, we won't flash background anymore to keep it clean like the design
                paddingTop: 60,
                paddingHorizontal: 20,
            }}
        >
            {/* Top Bar Pill */}
            <View style={{ alignItems: "center", marginBottom: 60 }}>
                <View style={{
                    flexDirection: "row",
                    backgroundColor: "#18181b",
                    borderRadius: 30,
                    paddingVertical: 10,
                    paddingHorizontal: 24,
                    alignItems: "center",
                    gap: 20,
                    borderWidth: 1,
                    borderColor: "#27272a",
                }}>
                    {/* Your Score */}
                    <Animated.View style={[scoreStyle, { alignItems: "center" }]}>
                        <Text style={{ color: "#22cc88", fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 }}>
                            YOU
                        </Text>
                        <Text style={{ color: "#fff", fontSize: 18, fontWeight: "900" }}>
                            {score}
                        </Text>
                    </Animated.View>

                    <View style={{ width: 1, height: 24, backgroundColor: "#27272a" }} />

                    {/* Timer */}
                    <View style={{ alignItems: "center" }}>
                        <Text style={{ color: "#71717a", fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 }}>
                            TIME
                        </Text>
                        <Text style={{ color: isUrgent ? "#ef4444" : "#fff", fontSize: 18, fontWeight: "900" }}>
                            {formatTime(timeLeft)}
                        </Text>
                    </View>

                    <View style={{ width: 1, height: 24, backgroundColor: "#27272a" }} />

                    {/* Opponent Score */}
                    <View style={{ alignItems: "center" }}>
                        <Text style={{ color: "#ef4444", fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 }}>
                            {opponent?.name?.slice(0, 6)?.toUpperCase() || "JOHN"}
                        </Text>
                        <Text style={{ color: "#fff", fontSize: 18, fontWeight: "900" }}>
                            {opponent?.score ?? 0}
                        </Text>
                    </View>
                </View>
            </View>

            {/* Question */}
            <Animated.View style={[{ alignItems: "center", marginBottom: 60 }, questionAnimStyle]}>
                <Text style={{ color: "#22cc88", fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1.5, marginBottom: 8 }}>
                    Solve Now
                </Text>
                <Text style={{ color: "#fff", fontSize: 48, fontWeight: "900", textAlign: "center", letterSpacing: 2 }}>
                    {currentQuestion.expression}
                </Text>

                {/* Progress Bar under equation */}
                <View style={{ width: "40%", height: 4, backgroundColor: "#27272a", borderRadius: 2, marginTop: 12, overflow: "hidden" }}>
                    <Animated.View style={[{ height: "100%", backgroundColor: isUrgent ? "#ef4444" : "#22cc88", borderRadius: 2 }, progressBarStyle]} />
                </View>
            </Animated.View>

            {/* Options Grid */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, justifyContent: "center", paddingHorizontal: 4 }}>
                {currentQuestion.options.map((option, i) => {

                    let isSelected = selectedOption === option;
                    let isCorrectAnswer = correctOption === option;

                    let cardBg = "#18181b";
                    let textColor = "#fff";
                    let borderColor = "#27272a";

                    if (selectedOption !== null) {
                        if (isCorrectAnswer) {
                            cardBg = "#064e3b"; // Dark green background
                            textColor = "#6ee7b7"; // Bright green text
                            borderColor = "#10b981"; // Green border
                        } else if (isSelected && !isCorrectAnswer) {
                            cardBg = "#450a0a"; // Dark red
                            textColor = "#fca5a5";
                            borderColor = "#ef4444";
                        }
                    }

                    return (
                        <TouchableOpacity
                            key={`${questionIndex}-${i}`}
                            onPress={() => handleAnswer(option)}
                            activeOpacity={0.75}
                            disabled={selectedOption !== null}
                            style={{ width: "46%" }}
                        >
                            <View
                                style={{
                                    backgroundColor: cardBg,
                                    borderRadius: 20,
                                    paddingVertical: 32,
                                    alignItems: "center",
                                    justifyContent: "center",
                                    borderWidth: 1.5,
                                    borderColor: borderColor,
                                    shadowColor: isCorrectAnswer ? "#10b981" : "transparent",
                                    shadowOffset: { width: 0, height: 0 },
                                    shadowOpacity: isCorrectAnswer ? 0.3 : 0,
                                    shadowRadius: 10,
                                }}
                            >
                                <Text style={{ color: textColor, fontSize: 32, fontWeight: "800" }}>
                                    {option}
                                </Text>
                            </View>
                        </TouchableOpacity>
                    );
                })}
            </View>
        </View>
    );
}
