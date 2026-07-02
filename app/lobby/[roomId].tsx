import { useEffect, useCallback, useState, useRef } from "react";
import {
    View,
    Text,
    TouchableOpacity,
    Share,
    Platform,
    ScrollView,
    StyleSheet,
    TextInput,
    ActivityIndicator,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { db } from "@/lib/db";
import { quizCache } from "@/lib/quizCache";
import QRCode from "react-native-qrcode-svg";
import Animated, {
    FadeInDown,
    FadeInUp,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withTiming,
    withSequence,
    Easing,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton } from "../../components/Button";

export default function LobbyScreen() {
    const { roomId, isHost, autoStart, gameType } = useLocalSearchParams<{
        roomId: string;
        isHost: string;
        autoStart?: string;
        gameType?: string;
    }>();
    const router = useRouter();
    const [copied, setCopied] = useState(false);
    const [userName, setUserName] = useState<string | null>(null);
    const [profileId, setProfileId] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [topicInput, setTopicInput] = useState("General Knowledge");
    const [questionCount, setQuestionCount] = useState<number>(15);
    const [isGenerating, setIsGenerating] = useState(false);

    useEffect(() => {
        const checkName = async () => {
            try {
                const storedName = await AsyncStorage.getItem("userName");
                const storedProfileId = await AsyncStorage.getItem("profileId");
                
                if (storedName && storedProfileId) {
                    setUserName(storedName);
                    setProfileId(storedProfileId);
                    // Update status in database to in-lobby
                    db.transact([
                        db.tx.profiles[storedProfileId].update({
                            status: "in-lobby",
                            lastActiveAt: Date.now()
                        })
                    ]);
                } else {
                    router.replace({
                        pathname: "/",
                        params: { redirectRoomId: roomId, gameType }
                    });
                }
            } catch {
                router.replace({
                    pathname: "/",
                    params: { redirectRoomId: roomId, gameType }
                });
            } finally {
                setIsLoading(false);
            }
        };
        checkName();
    }, [roomId, router]);

    // Update profile status back to idle on unmount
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

    const room = db.room("duel", roomId!);

    const { user: myPresence, peers, publishPresence } = db.rooms.usePresence(
        room,
        {
            initialPresence: {
                name: userName || "Player",
                score: 0,
                isReady: false,
                currentAnswer: null,
                questionsAnswered: 0,
            },
        }
    );

    const peerList = Object.entries(peers);
    const opponentEntry = peerList[0];
    const opponentName = opponentEntry ? opponentEntry[1].name : null;

    // Find host's gameType from peers if we are guest, otherwise use our local gameType
    const hostPeer = peerList.find(([_, peer]) => peer.isHost && peer.gameType);
    const activeGameType = isHost === "true" ? (gameType || "math") : (hostPeer?.[1]?.gameType || "math");

    const activeTopic = isHost === "true" ? topicInput : (hostPeer?.[1]?.quizTopic || "General Knowledge");
    const activeQuestionCount = isHost === "true" ? questionCount : (hostPeer?.[1]?.questionCount || 15);
    const isHostGenerating = hostPeer?.[1]?.isGenerating === true;
    const generating = isGenerating || isHostGenerating;

    const hasPublishedPresence = useRef(false);

    useEffect(() => {
        if (userName && !hasPublishedPresence.current) {
            publishPresence({
                name: userName,
                isHost: isHost === "true",
                gameType: isHost === "true" ? (gameType || "math") : undefined,
                quizTopic: isHost === "true" && (gameType || "math") === "quiz" ? topicInput : undefined,
                questionCount: isHost === "true" && (gameType || "math") === "quiz" ? questionCount : undefined,
            });
            hasPublishedPresence.current = true;
        }
    }, [userName, publishPresence, isHost, gameType, topicInput, questionCount]);

    // Live sync topic and questionCount changes from Host to Presence
    useEffect(() => {
        if (userName && isHost === "true" && activeGameType === "quiz") {
            publishPresence({ quizTopic: topicInput, questionCount });
        }
    }, [topicInput, questionCount, userName, isHost, activeGameType, publishPresence]);

    const publishStartGame = db.rooms.usePublishTopic(room, "startGame");

    db.rooms.useTopicEffect(room, "startGame", (data) => {
        if (!userName) return;
        if (data.gameType === "quiz" && data.questions) {
            quizCache.setQuestions(data.questions);
            quizCache.setTopic(data.quizTopic || "General Knowledge");
        }
        router.replace({
            pathname: "/duel/[roomId]",
            params: {
                roomId: roomId!,
                name: userName,
                startedAt: String(data.startedAt),
                gameType: data.gameType || activeGameType,
                isHost: isHost,
                questionCount: String(data.questionCount || activeQuestionCount),
            },
        });
    });

    // Pulse animation for waiting
    const pulseScale = useSharedValue(1);
    useEffect(() => {
        pulseScale.value = withRepeat(
            withSequence(
                withTiming(1.15, {
                    duration: 800,
                    easing: Easing.inOut(Easing.ease),
                }),
                withTiming(1, { duration: 800, easing: Easing.inOut(Easing.ease) })
            ),
            -1,
            false
        );
    }, []);

    const pulseStyle = useAnimatedStyle(() => ({
        transform: [{ scale: pulseScale.value }],
    }));

    const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL || "http://localhost:8787";

    const handleStartGame = useCallback(async () => {
        if (!userName) return;

        if (activeGameType === "quiz") {
            try {
                setIsGenerating(true);
                publishPresence({ isGenerating: true });

                const response = await fetch(`${BACKEND_URL}/api/v1/quiz/generate`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ topic: activeTopic, count: activeQuestionCount }),
                });

                if (!response.ok) {
                    throw new Error("Failed to generate quiz questions");
                }

                const result = await response.json();
                if (result.ok && Array.isArray(result.questions)) {
                    quizCache.setQuestions(result.questions);
                    quizCache.setTopic(activeTopic);

                    const startedAt = Date.now() + 3000;
                    publishStartGame({
                        startedAt,
                        gameType: "quiz",
                        quizTopic: activeTopic,
                        questions: result.questions,
                        questionCount: activeQuestionCount,
                    });

                    publishPresence({ isGenerating: false });

                    router.replace({
                        pathname: "/duel/[roomId]",
                        params: {
                            roomId: roomId!,
                            name: userName,
                            startedAt: String(startedAt),
                            gameType: "quiz",
                            isHost: "true",
                            questionCount: String(activeQuestionCount),
                        },
                    });
                } else {
                    throw new Error("Invalid response format");
                }
            } catch (error) {
                console.error("Error generating quiz:", error);
                alert("Could not generate quiz. Please check backend connection.");
                setIsGenerating(false);
                publishPresence({ isGenerating: false });
            }
        } else {
            // 3 second countdown
            const startedAt = Date.now() + 3000;
            publishStartGame({ startedAt, gameType: activeGameType });
            router.replace({
                pathname: "/duel/[roomId]",
                params: {
                    roomId: roomId!,
                    name: userName,
                    startedAt: String(startedAt),
                    gameType: activeGameType,
                    isHost: isHost,
                },
            });
        }
    }, [publishStartGame, roomId, userName, router, activeGameType, activeTopic, activeQuestionCount, publishPresence]);

    // Handle autostart for quick match matchmaking
    useEffect(() => {
        if (autoStart === "true" && isHost === "true" && opponentName) {
            const timer = setTimeout(() => {
                handleStartGame();
            }, 1500);
            return () => clearTimeout(timer);
        }
    }, [autoStart, isHost, opponentName, handleStartGame]);

    const origin = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "";
    const shareUrl = Platform.OS === "web"
        ? `${origin}/lobby/${roomId}?gameType=${activeGameType}`
        : Linking.createURL(`/lobby/${roomId}`, { queryParams: { gameType: activeGameType } });

    const handleCopy = async () => {
        await Clipboard.setStringAsync(shareUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleShare = async () => {
        try {
            await Share.share({
                title: activeGameType === "tug" ? "Math Tug of War Duel" : "Math Duel",
                message: `Join my ${activeGameType === "tug" ? "Math Tug of War" : "Math"} Duel! Room code: ${roomId}\nOr tap this link to join: ${shareUrl}`,
                url: shareUrl,
            });
        } catch { }
    };

    if (isLoading || !userName) {
        return <View style={{ flex: 1, backgroundColor: colors.bgBlack }} />;
    }

    if (generating) {
        return (
            <View style={{ flex: 1, backgroundColor: colors.bgBlack, justifyContent: "center", alignItems: "center", padding: spacing.xl }}>
                <ActivityIndicator size="large" color={colors.blue} />
                <Text style={{ fontFamily: 'Anton_400Regular', color: colors.blue, fontSize: 28, marginTop: 24, textAlign: 'center' }}>
                    GENERATING AI QUIZ...
                </Text>
                <Text style={{ fontFamily: 'Anton_400Regular', color: colors.white, fontSize: 18, marginTop: 12, textAlign: 'center' }}>
                    TOPIC: "{activeTopic}"
                </Text>
                <Text style={{ fontFamily: 'Anton_400Regular', color: colors.white + "50", fontSize: 14, marginTop: 16 }}>
                    Creating custom DeepSeek questions 🧠
                </Text>
            </View>
        );
    }

    if (autoStart === "true") {
        return (
            <View style={{ flex: 1, backgroundColor: colors.bgBlack, justifyContent: "center", alignItems: "center" }}>
                <Animated.View style={pulseStyle}>
                    <Text style={{ fontFamily: 'Anton_400Regular', color: colors.green, fontSize: 36 }}>FINDING MATCH...</Text>
                </Animated.View>
                <Text style={{ fontFamily: 'Anton_400Regular', color: colors.white, fontSize: 20, marginTop: 16 }}>ESTIMATED WAIT: {"<"} 10S</Text>
            </View>
        );
    }

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: colors.bgBlack }}
            contentContainerStyle={{
                flexGrow: 1,
                alignItems: "center",
                paddingHorizontal: layout.screenPaddingH,
                paddingTop: spacing.xl,
                paddingBottom: spacing.xl,
            }}
        >
            {/* Header */}
            <View style={{ width: "100%", flexDirection: "row", alignItems: "center", marginBottom: spacing.lg }}>
                <TouchableOpacity onPress={() => router.replace("/")} style={styles.backButton}>
                    <Text style={styles.backButtonText}>← BACK</Text>
                </TouchableOpacity>
                <Animated.View entering={FadeInDown.delay(100).duration(400)} style={{ flex: 1, alignItems: "center", marginLeft: -48 }}>
                    <Text style={styles.headerTitle} numberOfLines={1}>
                        {activeGameType === "tug" ? "TUG OF WAR LOBBY" : activeGameType === "quiz" ? "AI QUIZ LOBBY" : "MATH DUEL LOBBY"}
                    </Text>
                </Animated.View>
            </View>

            {/* Topic Selection & Length Card (Only for Quiz mode) */}
            {activeGameType === "quiz" && (
                <Animated.View entering={FadeInDown.delay(150).duration(400)} style={{ width: "100%", maxWidth: 360, marginBottom: spacing.lg }}>
                    <View style={[styles.playerCard, { backgroundColor: colors.white, flexDirection: "column", alignItems: "stretch", gap: 14 }]}>
                        {/* Topic Header */}
                        <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 16 }}>
                            {isHost === "true" ? "🧠 SET QUIZ TOPIC" : "🧠 QUIZ TOPIC"}
                        </Text>
                        {isHost === "true" ? (
                            <View style={{ gap: 8 }}>
                                <TextInput
                                    value={topicInput}
                                    onChangeText={setTopicInput}
                                    placeholder="e.g. Science, Pop Culture, Anime"
                                    placeholderTextColor={colors.black + "50"}
                                    style={styles.topicInput}
                                    maxLength={30}
                                />
                                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                                    {["Science", "History", "Pop Culture", "Gaming"].map((suggestion) => (
                                        <TouchableOpacity
                                            key={suggestion}
                                            onPress={() => setTopicInput(suggestion)}
                                            style={{
                                                backgroundColor: topicInput === suggestion ? colors.blue : colors.offwhite,
                                                borderWidth: 1.5,
                                                borderColor: colors.black,
                                                borderRadius: layout.borderRadius.pill,
                                                paddingHorizontal: 10,
                                                paddingVertical: 4,
                                            }}
                                        >
                                            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.black }}>
                                                {suggestion.toUpperCase()}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            </View>
                        ) : (
                            <View style={styles.topicDisplayContainer}>
                                <Text style={styles.topicDisplayText}>
                                    {activeTopic}
                                </Text>
                            </View>
                        )}

                        {/* Question Count Selector (Host) or Display (Guest) */}
                        <View style={{ borderTopWidth: 1.5, borderTopColor: colors.black + "20", paddingTop: 10, gap: 8 }}>
                            <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14 }}>
                                🎯 NUMBER OF QUESTIONS: {activeQuestionCount}
                            </Text>
                            {isHost === "true" ? (
                                <View style={{ flexDirection: "row", gap: 8 }}>
                                    {[15, 20, 25, 30].map((count) => {
                                        const isSelected = questionCount === count;
                                        return (
                                            <TouchableOpacity
                                                key={count}
                                                onPress={() => setQuestionCount(count)}
                                                style={{
                                                    flex: 1,
                                                    backgroundColor: isSelected ? colors.green : colors.offwhite,
                                                    borderWidth: 2,
                                                    borderColor: colors.black,
                                                    borderRadius: layout.borderRadius.md,
                                                    paddingVertical: 6,
                                                    alignItems: "center",
                                                    shadowColor: colors.black,
                                                    shadowOffset: { width: isSelected ? 2 : 0, height: isSelected ? 2 : 0 },
                                                    shadowOpacity: 1,
                                                    shadowRadius: 0,
                                                }}
                                            >
                                                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.black }}>
                                                    {count}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            ) : (
                                <View style={{ backgroundColor: colors.offwhite, borderWidth: 1.5, borderColor: colors.black, borderRadius: layout.borderRadius.md, paddingVertical: 6, paddingHorizontal: 12, alignItems: "center" }}>
                                    <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black }}>
                                        {activeQuestionCount} QUESTIONS MATCH
                                    </Text>
                                </View>
                            )}
                        </View>
                    </View>
                </Animated.View>
            )}

            {/* QR Code and Room Code (Only for Host) */}
            {isHost === "true" && (
                <Animated.View entering={FadeInDown.delay(200).duration(400)} style={{ flexDirection: "row", alignItems: "center", width: "100%", maxWidth: 360, marginBottom: spacing.lg, gap: 16 }}>
                    {/* QR Code (Left) */}
                    <View style={styles.qrContainer}>
                        <QRCode value={roomId || "none"} size={120} color={colors.black} backgroundColor={colors.white} />
                    </View>
                    
                    {/* Room Code & Actions (Right) */}
                    <View style={{ flex: 1, gap: 8 }}>
                        {/* Room Code */}
                        <View style={[styles.codeContainer, { borderRadius: layout.borderRadius.pill }]}>
                            <Text style={styles.codeText}>
                                {roomId}
                            </Text>
                        </View>
 
                        {/* Copy Button */}
                        <TouchableOpacity onPress={handleCopy} activeOpacity={0.7} style={[styles.actionButton, { backgroundColor: colors.white, borderRadius: layout.borderRadius.pill }]}>
                            <Text style={styles.actionButtonText}>
                                {copied ? "COPIED ✅" : "COPY"}
                            </Text>
                        </TouchableOpacity>
 
                        {/* Share Button */}
                        <TouchableOpacity onPress={handleShare} activeOpacity={0.7} style={[styles.actionButton, { backgroundColor: colors.purple, borderRadius: layout.borderRadius.pill }]}>
                            <Text style={styles.actionButtonText}>
                                SHARE 🚀
                            </Text>
                        </TouchableOpacity>
                    </View>
                </Animated.View>
            )}
 
            {/* Players */}
            <Animated.View entering={FadeInUp.delay(300).duration(400)} style={{ width: "100%", maxWidth: 340, gap: 12, marginBottom: spacing.xl }}>
                {/* Player 1 (You) */}
                <View style={[styles.playerCard, { backgroundColor: colors.green }]}>
                    <View style={[styles.avatar, { backgroundColor: colors.white }]}>
                        <Text style={styles.avatarText}>{(userName || 'P').charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.playerName}>{userName}</Text>
                        <Text style={styles.playerStatus}>READY</Text>
                    </View>
                    <View style={styles.youBadge}>
                        <Text style={styles.youBadgeText}>YOU</Text>
                    </View>
                </View>

                {/* VS */}
                <View style={styles.vsContainer}>
                    <View style={styles.vsBadge}>
                        <Text style={styles.vsText}>VS</Text>
                    </View>
                </View>

                {/* Player 2 (Opponent) */}
                <View style={[styles.playerCard, { backgroundColor: colors.white }]}>
                    {opponentName ? (
                        <>
                            <View style={[styles.avatar, { backgroundColor: colors.purple }]}>
                                <Text style={styles.avatarText}>{(opponentName || 'O').charAt(0).toUpperCase()}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.playerName}>{opponentName}</Text>
                                <Text style={styles.playerStatus}>CONNECTED</Text>
                            </View>
                        </>
                    ) : (
                        <>
                            <Animated.View style={[styles.avatar, { backgroundColor: colors.offwhite, borderStyle: "dashed" }, pulseStyle]}>
                                <Text style={styles.avatarText}>⏳</Text>
                            </Animated.View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.playerName}>WAITING...</Text>
                                <Text style={styles.playerStatus}>NOT CONNECTED</Text>
                            </View>
                        </>
                    )}
                </View>
            </Animated.View>

            {/* Start Button */}
            {isHost === "true" && (
                <Animated.View entering={FadeInUp.delay(400).duration(400)} style={{ width: "100%", maxWidth: 340 }}>
                    <CTAButton 
                        label="🚀 START DUEL" 
                        color="green" 
                        disabled={!opponentName} 
                        onPress={handleStartGame} 
                    />
                </Animated.View>
            )}

            {isHost !== "true" && (
                <Animated.View entering={FadeInUp.delay(400).duration(400)}>
                    <View style={[styles.playerCard, { backgroundColor: colors.yellow }]}>
                        <Text style={[styles.playerName, { textAlign: 'center' }]}>
                            WAITING FOR HOST... ⏳
                        </Text>
                    </View>
                </Animated.View>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    backButton: {
        paddingVertical: spacing.xs,
        paddingHorizontal: spacing.sm,
        backgroundColor: colors.white,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        borderRadius: layout.borderRadius.pill,
        zIndex: 10,
    },
    backButtonText: {
        fontFamily: 'Anton_400Regular',
        fontSize: 16,
        color: colors.black,
    },
    headerTitle: {
        fontFamily: 'Anton_400Regular',
        fontSize: 48,
        color: colors.white,
        textAlign: "center",
    },
    qrContainer: {
        backgroundColor: colors.white,
        borderRadius: layout.borderRadius.xl,
        padding: spacing.md,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
    },
    codeContainer: {
        backgroundColor: colors.white,
        borderRadius: layout.borderRadius.md,
        paddingVertical: spacing.sm,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        alignItems: "center",
    },
    codeText: {
        color: colors.black,
        fontSize: 24,
        fontFamily: 'Anton_400Regular',
        letterSpacing: 2,
    },
    actionButton: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        paddingVertical: spacing.sm,
        borderRadius: layout.borderRadius.md,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
    },
    actionButtonText: {
        color: colors.black,
        fontFamily: 'Anton_400Regular',
        fontSize: 16,
    },
    playerCard: {
        borderRadius: layout.borderRadius.xl,
        padding: spacing.md,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
        flexDirection: "row",
        alignItems: "center",
        gap: 16,
    },
    avatar: {
        width: 56,
        height: 56,
        borderRadius: 28,
        justifyContent: "center",
        alignItems: "center",
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
    },
    avatarText: {
        fontFamily: 'Anton_400Regular',
        fontSize: 28,
        color: colors.black,
    },
    playerName: {
        color: colors.black,
        fontSize: 24,
        fontFamily: 'Anton_400Regular',
    },
    playerStatus: {
        color: colors.black,
        fontSize: 14,
        fontFamily: 'Anton_400Regular',
    },
    youBadge: {
        backgroundColor: colors.black,
        paddingHorizontal: spacing.sm,
        paddingVertical: spacing.xs,
        borderRadius: layout.borderRadius.pill,
    },
    youBadgeText: {
        color: colors.white,
        fontSize: 14,
        fontFamily: 'Anton_400Regular',
    },
    vsContainer: {
        alignItems: "center",
        zIndex: 10,
        marginVertical: -16,
    },
    vsBadge: {
        backgroundColor: colors.orange,
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.xs,
        borderRadius: layout.borderRadius.pill,
        borderWidth: layout.cardBorderWidth,
        borderColor: colors.black,
    },
    vsText: {
        color: colors.black,
        fontSize: 24,
        fontFamily: 'Anton_400Regular',
    },
    topicInput: {
         backgroundColor: colors.offwhite,
         color: colors.black,
         borderWidth: layout.cardBorderWidth - 1,
         borderColor: colors.black,
         borderRadius: layout.borderRadius.md - 4,
         fontSize: 16,
         fontFamily: "Anton_400Regular",
         paddingVertical: 10,
         paddingHorizontal: spacing.sm,
    },
    topicDisplayContainer: {
        backgroundColor: colors.blue,
        borderRadius: layout.borderRadius.md - 4,
        paddingVertical: 12,
        alignItems: "center",
        borderWidth: layout.cardBorderWidth - 1,
        borderColor: colors.black,
    },
    topicDisplayText: {
        color: colors.black,
        fontSize: 18,
        fontFamily: "Anton_400Regular",
        letterSpacing: 1,
    },
});
