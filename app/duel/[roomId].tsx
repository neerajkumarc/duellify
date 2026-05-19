import { useEffect, useState, useCallback } from "react";
import { View, Text, StyleSheet } from "react-native";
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
import * as Haptics from "expo-haptics";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton, AnswerButton } from "../../components/Button";
import { TimerBar } from "../../components/TimerBar";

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
    const [feedbackColor, setFeedbackColor] = useState<"correct" | "wrong" | null>(null);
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
                setFeedbackColor("correct");

                // Haptic
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

                // Score pop animation
                scorePopScale.value = withSequence(
                    withSpring(1.4, { damping: 4 }),
                    withSpring(1, { damping: 8 })
                );
            } else {
                // Wrong answer: deduct 3 points (min 0) and reset streak
                setScore((s) => Math.max(0, s - 3));
                setStreak(0);
                setFeedbackColor("wrong");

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
                    backgroundColor: colors.bgBlack,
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
        const opponentScore = opponent?.score ?? 0;
        const won = score > opponentScore;
        const tied = score === opponentScore;

        return (
            <View
                style={{
                    flex: 1,
                    backgroundColor: colors.bgGreen,
                    justifyContent: "center",
                    alignItems: "center",
                    paddingHorizontal: layout.screenPaddingH,
                }}
            >
                <Animated.View entering={ZoomIn.springify()} style={{ alignItems: "center" }}>
                    <Text style={{ fontSize: 80, textAlign: "center", marginBottom: spacing.md }}>
                        {tied ? "🤝" : won ? "🏆" : "💥"}
                    </Text>
                    <Text
                        style={{
                            fontSize: 64,
                            fontFamily: "Anton_400Regular",
                            color: colors.black,
                            textAlign: "center",
                            textTransform: "uppercase",
                            lineHeight: 64,
                        }}
                    >
                        {tied ? "IT'S A TIE!" : won ? "YOU WON!" : "NICE TRY!"}
                    </Text>
                </Animated.View>

                {/* Score Cards */}
                <Animated.View
                    entering={FadeInUp.delay(300).springify()}
                    style={{ width: "100%", maxWidth: 340, marginTop: spacing.xxxl, gap: spacing.md }}
                >
                    {/* Your Score */}
                    <View
                        style={{
                            backgroundColor: colors.white,
                            borderRadius: layout.borderRadius.xl,
                            padding: spacing.xl,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: layout.cardBorderWidth,
                            borderColor: colors.black,
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.green, justifyContent: "center", alignItems: "center", borderWidth: layout.cardBorderWidth, borderColor: colors.black }}>
                                <Text style={{ fontSize: 24, fontFamily: "Anton_400Regular", color: colors.black }}>{name.charAt(0).toUpperCase()}</Text>
                            </View>
                            <View>
                                <Text style={{ color: colors.black, fontSize: 24, fontFamily: "Anton_400Regular" }}>{name}</Text>
                            </View>
                        </View>
                        <Text style={{ color: colors.black, fontSize: 48, fontFamily: "Anton_400Regular" }}>{score}</Text>
                    </View>

                    {/* Opponent Score */}
                    <View
                        style={{
                            backgroundColor: colors.offwhite,
                            borderRadius: layout.borderRadius.xl,
                            padding: spacing.xl,
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderWidth: layout.cardBorderWidth,
                            borderColor: colors.black,
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.purple, justifyContent: "center", alignItems: "center", borderWidth: layout.cardBorderWidth, borderColor: colors.black }}>
                                <Text style={{ fontSize: 24, fontFamily: "Anton_400Regular", color: colors.black }}>{(opponent?.name || "O").charAt(0).toUpperCase()}</Text>
                            </View>
                            <View>
                                <Text style={{ color: colors.black, fontSize: 24, fontFamily: "Anton_400Regular" }}>{opponent?.name || "OPP"}</Text>
                            </View>
                        </View>
                        <Text style={{ color: colors.black, fontSize: 48, fontFamily: "Anton_400Regular" }}>{opponentScore}</Text>
                    </View>
                </Animated.View>

                {/* Go back */}
                <Animated.View
                    entering={FadeInUp.delay(600).springify()}
                    style={{ width: "100%", maxWidth: 340, marginTop: spacing.xxxl }}
                >
                    <CTAButton label="PLAY AGAIN" color="white" onPress={() => router.replace("/")} />
                </Animated.View>
            </View>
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
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.md }}>
                    <Animated.View style={[scoreStyle, { flex: 1 }]}>
                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 20, color: colors.black }}>SCORE: {score}</Text>
                    </Animated.View>
                    
                    <View style={{ flex: 1, alignItems: "center" }}>
                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 28, color: timeLeft <= 5 ? colors.wrong : colors.black }}>
                            {timeLeft}S
                        </Text>
                    </View>
                    
                    <View style={{ flex: 1, alignItems: "flex-end" }}>
                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 20, color: colors.black }}>OPP: {opponent?.score ?? 0}</Text>
                    </View>
                </View>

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
                                fontSize: 64,
                                color: colors.black,
                                textAlign: 'center',
                            }}>
                                {currentQuestion.expression}
                            </Text>
                        </View>
                    </Animated.View>
                </View>

                {/* Options Grid */}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.md, justifyContent: "space-between", marginBottom: spacing.xxxl }}>
                    {currentQuestion.options.map((option, i) => {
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
            </View>
        </View>
    );
}
