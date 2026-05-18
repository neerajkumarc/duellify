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
                setFeedbackColor("#a3e635");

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
                setFeedbackColor("#ef4444");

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
            }, 600); // 600ms delay for better animation feel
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
                    backgroundColor: "#0f172a",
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
                            fontSize: 160,
                            fontWeight: "900",
                            color: "#a3e635",
                            textAlign: "center",
                            textShadowColor: "rgba(163, 230, 53, 0.5)",
                            textShadowOffset: { width: 0, height: 4 },
                            textShadowRadius: 20,
                        }}
                    >
                        {countdownValue}
                    </Text>
                </Animated.View>
                <Text
                    style={{
                        color: "#94a3b8",
                        fontSize: 24,
                        fontWeight: "900",
                        marginTop: 16,
                        textTransform: "uppercase",
                        letterSpacing: 4,
                    }}
                >
                    Get Ready!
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
                    backgroundColor: "#0f172a",
                    justifyContent: "center",
                    alignItems: "center",
                    paddingHorizontal: 32,
                }}
            >
                <Animated.View entering={ZoomIn.springify()} style={{ alignItems: "center" }}>
                    <Text style={{ fontSize: 80, textAlign: "center", marginBottom: 16 }}>
                        {tied ? "🤝" : won ? "🏆" : "💥"}
                    </Text>
                    <Text
                        style={{
                            fontSize: 48,
                            fontWeight: "900",
                            color: tied ? "#facc15" : won ? "#a3e635" : "#ef4444",
                            textAlign: "center",
                        }}
                    >
                        {tied ? "It's a Tie!" : won ? "You Won!" : "You Lost!"}
                    </Text>
                </Animated.View>

                {/* Score Cards */}
                <Animated.View
                    entering={FadeInUp.delay(300).springify()}
                    style={{ width: "100%", maxWidth: 340, marginTop: 40, gap: 16 }}
                >
                    {/* Your Score */}
                    <View
                        style={{
                            backgroundColor: "#1e293b",
                            borderRadius: 24,
                            padding: 24,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: 2,
                            borderColor: won || tied ? "#a3e635" : "#334155",
                            borderBottomWidth: 8,
                            borderBottomColor: won || tied ? "#65a30d" : "#404040",
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "rgba(163, 230, 53, 0.2)", justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: "#a3e635" }}>
                                <Text style={{ fontSize: 24 }}>🧑</Text>
                            </View>
                            <View>
                                <Text style={{ color: "#f8fafc", fontSize: 20, fontWeight: "900" }}>{name}</Text>
                                <Text style={{ color: "#94a3b8", fontSize: 14, fontWeight: "600" }}>{questionsAnswered} qs</Text>
                            </View>
                        </View>
                        <Text style={{ color: "#f8fafc", fontSize: 40, fontWeight: "900" }}>{score}</Text>
                    </View>

                    {/* Opponent Score */}
                    <View
                        style={{
                            backgroundColor: "#1e293b",
                            borderRadius: 24,
                            padding: 24,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: 2,
                            borderColor: !won && !tied ? "#ec4899" : "#334155",
                            borderBottomWidth: 8,
                            borderBottomColor: !won && !tied ? "#be185d" : "#404040",
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "rgba(236, 72, 153, 0.2)", justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: "#ec4899" }}>
                                <Text style={{ fontSize: 24 }}>👤</Text>
                            </View>
                            <View>
                                <Text style={{ color: "#f8fafc", fontSize: 20, fontWeight: "900" }}>{opponent?.name || "Opponent"}</Text>
                                <Text style={{ color: "#94a3b8", fontSize: 14, fontWeight: "600" }}>{opponent?.questionsAnswered ?? 0} qs</Text>
                            </View>
                        </View>
                        <Text style={{ color: "#f8fafc", fontSize: 40, fontWeight: "900" }}>{opponentScore}</Text>
                    </View>
                </Animated.View>

                {/* Go back */}
                <Animated.View
                    entering={FadeInUp.delay(600).springify()}
                    style={{ width: "100%", maxWidth: 340, marginTop: 40 }}
                >
                    <TouchableOpacity onPress={() => router.replace("/")} activeOpacity={0.7}>
                        <View
                            style={{
                                backgroundColor: "#a3e635",
                                borderRadius: 20,
                                paddingVertical: 20,
                                alignItems: "center",
                                borderWidth: 2,
                                borderColor: "#a3e635",
                                borderBottomWidth: 8,
                                borderBottomColor: "#65a30d",
                            }}
                        >
                            <Text style={{ color: "#0f172a", fontSize: 22, fontWeight: "900" }}>⬅️ Play Again</Text>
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
                backgroundColor: "#0f172a",
                paddingTop: 60,
                paddingHorizontal: 20,
            }}
        >
            {/* Top Bar Pill */}
            <View style={{ alignItems: "center", marginBottom: 40 }}>
                <View style={{
                    flexDirection: "row",
                    backgroundColor: "#1e293b",
                    borderRadius: 32,
                    paddingVertical: 12,
                    paddingHorizontal: 32,
                    alignItems: "center",
                    gap: 32,
                    borderWidth: 2,
                    borderColor: "#334155",
                    borderBottomWidth: 6,
                    borderBottomColor: "#404040",
                }}>
                    {/* Your Score */}
                    <Animated.View style={[scoreStyle, { alignItems: "center" }]}>
                        <Text style={{ color: "#a3e635", fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 }}>
                            YOU
                        </Text>
                        <Text style={{ color: "#f8fafc", fontSize: 24, fontWeight: "900" }}>
                            {score}
                        </Text>
                    </Animated.View>

                    <View style={{ width: 2, height: 32, backgroundColor: "#334155", borderRadius: 1 }} />

                    {/* Timer */}
                    <View style={{ alignItems: "center" }}>
                        <Text style={{ color: "#94a3b8", fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 }}>
                            TIME
                        </Text>
                        <Text style={{ color: isUrgent ? "#ef4444" : "#f8fafc", fontSize: 24, fontWeight: "900" }}>
                            {formatTime(timeLeft)}
                        </Text>
                    </View>

                    <View style={{ width: 2, height: 32, backgroundColor: "#334155", borderRadius: 1 }} />

                    {/* Opponent Score */}
                    <View style={{ alignItems: "center" }}>
                        <Text style={{ color: "#ec4899", fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 }}>
                            {opponent?.name?.slice(0, 6)?.toUpperCase() || "OPP"}
                        </Text>
                        <Text style={{ color: "#f8fafc", fontSize: 24, fontWeight: "900" }}>
                            {opponent?.score ?? 0}
                        </Text>
                    </View>
                </View>
            </View>


            {/* Question */}
            <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
                <Animated.View style={[{ alignItems: "center" }, questionAnimStyle]}>
                    <View style={{ backgroundColor: "#1e293b", paddingHorizontal: 40, paddingVertical: 32, borderRadius: 32, borderWidth: 2, borderColor: "#334155", borderBottomWidth: 8, borderBottomColor: "#404040" }}>
                        <Text style={{ color: "#f8fafc", fontSize: 64, fontWeight: "900", textAlign: "center", letterSpacing: 2 }}>
                            {currentQuestion.expression}
                        </Text>
                    </View>
                </Animated.View>
            </View>

            {/* Options Grid */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, justifyContent: "center", paddingHorizontal: 8, marginBottom: 40 }}>
                {currentQuestion.options.map((option, i) => {

                    let isSelected = selectedOption === option;
                    let isCorrectAnswer = correctOption === option;

                    let cardBg = "#1e293b";
                    let textColor = "#f8fafc";
                    let borderColor = "#334155";
                    let borderBottomColor = "#404040";
                    let scale = 1;

                    if (selectedOption !== null) {
                        if (isCorrectAnswer) {
                            cardBg = "#10b981"; // Bright Green
                            textColor = "#064e3b"; // Dark green text
                            borderColor = "#10b981";
                            borderBottomColor = "#047857";
                        } else if (isSelected && !isCorrectAnswer) {
                            cardBg = "#ef4444"; // Red
                            textColor = "#450a0a"; // Dark red text
                            borderColor = "#ef4444";
                            borderBottomColor = "#b91c1c";
                        }
                    }

                    return (
                        <TouchableOpacity
                            key={`${questionIndex}-${i}`}
                            onPress={() => handleAnswer(option)}
                            activeOpacity={0.8}
                            disabled={selectedOption !== null}
                            style={{ width: "46%" }}
                        >
                            <Animated.View
                                style={{
                                    backgroundColor: cardBg,
                                    borderRadius: 24,
                                    paddingVertical: 32,
                                    alignItems: "center",
                                    justifyContent: "center",
                                    borderWidth: 2,
                                    borderColor: borderColor,
                                    borderBottomWidth: isSelected ? 2 : 8, // Press effect
                                    borderBottomColor: borderBottomColor,
                                    transform: [{ translateY: isSelected ? 6 : 0 }], // Physical press effect
                                }}
                            >
                                <Text style={{ color: textColor, fontSize: 36, fontWeight: "900" }}>
                                    {option}
                                </Text>
                            </Animated.View>
                        </TouchableOpacity>
                    );
                })}
            </View>
        </View>
    );
}
