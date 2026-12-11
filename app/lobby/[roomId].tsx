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
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { getStoredSession } from "@/lib/api";
import {
    DuelRoomClient,
    getSharedPresenceClient,
    type DuelPlayerSnapshot,
    type DuelServerMessage,
    type GameType,
    type RoomPhase,
} from "@/lib/realtime";
import { isGameType } from "../../shared/protocol";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton } from "../../components/ui/Button";
import { BackButton } from "../../components/ui/BackButton";

function parseGameType(raw?: string): GameType {
    return isGameType(raw) ? raw : "math";
}

export default function LobbyScreen() {
    const { roomId, isHost, autoStart, gameType } = useLocalSearchParams<{
        roomId: string;
        isHost?: string;
        autoStart?: string;
        gameType?: string;
    }>();
    const router = useRouter();

    const normalizedRoomId = (roomId || "").trim().toUpperCase();
    const paramIsHost = isHost === "true";
    const initialParamGameType = parseGameType(gameType);

    const [copied, setCopied] = useState(false);
    const [userName, setUserName] = useState<string | null>(null);
    const [profileId, setProfileId] = useState<string | null>(null);
    const [authToken, setAuthToken] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    const [players, setPlayers] = useState<DuelPlayerSnapshot[]>([]);
    const [activeGameType, setActiveGameType] = useState<GameType>(initialParamGameType);
    const [topicInput, setTopicInput] = useState("General Knowledge");
    const [activeTopic, setActiveTopic] = useState("General Knowledge");
    const [questionCount, setQuestionCount] = useState<number>(initialParamGameType === "ttt" ? 3 : 15);
    const [activeQuestionCount, setActiveQuestionCount] = useState<number>(initialParamGameType === "ttt" ? 3 : 15);
    const [isGenerating, setIsGenerating] = useState(false);
    const [roomError, setRoomError] = useState<string | null>(null);

    const clientRef = useRef<DuelRoomClient | null>(null);
    const navigatingToDuelRef = useRef(false);
    const hasEditedConfigRef = useRef(false);
    const hasAutoStartedRef = useRef(false);
    const effectiveIsHostRef = useRef(paramIsHost);
    const roomPhaseRef = useRef<RoomPhase | null>(null);
    const startSentRef = useRef(false);

    useEffect(() => {
        let cancelled = false;

        const checkSession = async () => {
            try {
                const session = await getStoredSession();
                if (cancelled) return;

                if (session.authToken && session.profileId && session.userName && normalizedRoomId) {
                    setAuthToken(session.authToken);
                    setProfileId(session.profileId);
                    setUserName(session.userName);
                } else {
                    router.replace({
                        pathname: "/",
                        params: { redirectRoomId: normalizedRoomId || roomId, gameType },
                    });
                }
            } catch {
                if (!cancelled) {
                    router.replace({
                        pathname: "/",
                        params: { redirectRoomId: normalizedRoomId || roomId, gameType },
                    });
                }
            } finally {
                if (!cancelled) {
                    setIsLoading(false);
                }
            }
        };

        checkSession();

        return () => {
            cancelled = true;
        };
    }, [normalizedRoomId, roomId, gameType, router]);

    const mePlayer = profileId ? players.find((p) => p.profileId === profileId) : undefined;
    const effectiveIsHost = mePlayer ? mePlayer.isHost : paramIsHost;
    effectiveIsHostRef.current = effectiveIsHost;

    const opponent = profileId
        ? players.find((p) => p.profileId !== profileId && p.connected) ??
          players.find((p) => p.profileId !== profileId)
        : undefined;
    const opponentName = opponent && opponent.connected ? opponent.name : null;

    // Connect shared PresenceClient ("in-lobby") and room DuelRoomClient
    useEffect(() => {
        if (!authToken || !profileId || !userName || !normalizedRoomId) return;

        navigatingToDuelRef.current = false;

        const presence = getSharedPresenceClient();
        void presence.connect(authToken);
        presence.setStatus("in-lobby");

        const client = new DuelRoomClient(normalizedRoomId, { gameType: initialParamGameType });
        clientRef.current = client;

        const navigateToDuel = (params: {
            startedAt: number;
            endsAt: number;
            gameType: GameType;
            quizTopic: string;
            questionCount: number;
            isHost: boolean;
        }) => {
            if (navigatingToDuelRef.current) return;
            navigatingToDuelRef.current = true;
            router.replace({
                pathname: "/duel/[roomId]",
                params: {
                    roomId: normalizedRoomId,
                    name: userName,
                    startedAt: String(params.startedAt),
                    endsAt: String(params.endsAt),
                    gameType: params.gameType,
                    isHost: String(params.isHost),
                    questionCount: String(params.questionCount),
                    quizTopic: params.quizTopic,
                },
            });
        };

        const unsubscribe = client.subscribe((msg: DuelServerMessage) => {
            switch (msg.type) {
                case "room_state": {
                    roomPhaseRef.current = msg.phase;
                    // Still in lobby per the server: a start sent before a
                    // drop/reconnect never landed, so allow retrying it.
                    if (msg.phase === "lobby") startSentRef.current = false;
                    setPlayers(msg.players);
                    setActiveGameType(msg.gameType);
                    setActiveTopic(msg.quizTopic || "General Knowledge");
                    setActiveQuestionCount(msg.questionCount || 15);
                    setIsGenerating(msg.isGenerating);

                    const me = msg.players.find((p) => p.profileId === profileId);
                    const amHost = me ? me.isHost : paramIsHost;
                    effectiveIsHostRef.current = amHost;

                    if (!hasEditedConfigRef.current) {
                        if (msg.quizTopic) setTopicInput(msg.quizTopic);
                        if (msg.questionCount) setQuestionCount(msg.questionCount);
                    }

                    if (
                        (msg.phase === "countdown" || msg.phase === "playing" || msg.phase === "finished") &&
                        msg.startedAt &&
                        msg.endsAt
                    ) {
                        navigateToDuel({
                            startedAt: msg.startedAt,
                            endsAt: msg.endsAt,
                            gameType: msg.gameType,
                            quizTopic: msg.quizTopic || "General Knowledge",
                            questionCount: msg.questionCount || 15,
                            isHost: amHost,
                        });
                    }
                    break;
                }
                case "player_presence": {
                    setPlayers(msg.players);
                    break;
                }
                case "config_updated": {
                    setActiveGameType(msg.gameType);
                    setActiveTopic(msg.quizTopic);
                    setActiveQuestionCount(msg.questionCount);
                    if (!effectiveIsHostRef.current) {
                        setTopicInput(msg.quizTopic);
                        setQuestionCount(msg.questionCount);
                    }
                    break;
                }
                case "generating_quiz": {
                    setIsGenerating(msg.isGenerating);
                    if (msg.topic) {
                        setActiveTopic(msg.topic);
                    }
                    if (typeof msg.questionCount === "number") {
                        setActiveQuestionCount(msg.questionCount);
                    }
                    break;
                }
                case "game_starting": {
                    setIsGenerating(false);
                    navigateToDuel({
                        startedAt: msg.startedAt,
                        endsAt: msg.endsAt,
                        gameType: msg.gameType,
                        quizTopic: msg.quizTopic || "General Knowledge",
                        questionCount: msg.questionCount || 15,
                        isHost: effectiveIsHostRef.current,
                    });
                    break;
                }
                case "error": {
                    setIsGenerating(false);
                    startSentRef.current = false;
                    if (msg.code === "UNAUTHORIZED") {
                        router.replace({
                            pathname: "/",
                            params: { redirectRoomId: normalizedRoomId, gameType },
                        });
                    } else if (msg.code === "ROOM_FULL") {
                        setRoomError(msg.message || "This room already has 2 players.");
                    } else if (msg.code === "INVALID_PHASE") {
                        // Server already left lobby (duplicate/late start, or a
                        // config sync racing the start): resync room_state —
                        // which navigates to the duel — instead of alerting.
                        client.join({ gameType: initialParamGameType });
                    } else {
                        alert(msg.message || "Could not start match. Please try again.");
                    }
                    break;
                }
            }
        });

        void client.connect(authToken);
        client.join({
            // Always carry the URL's gameType (e.g. ?gameType=flags from a
            // challenge): the server only applies it for the host, but sending
            // it from both sides keeps client and room_state in agreement.
            gameType: initialParamGameType,
            quizTopic:
                paramIsHost && initialParamGameType === "quiz"
                    ? "General Knowledge"
                    : undefined,
            questionCount:
                paramIsHost && initialParamGameType === "ttt"
                    ? 3
                    : paramIsHost && (initialParamGameType === "quiz" || initialParamGameType === "flags")
                      ? 15
                      : undefined,
        });

        return () => {
            unsubscribe();
            // Same reason as the duel screen: browser/hardware back unmounts
            // through here without the explicit leave button.
            if (!navigatingToDuelRef.current) {
                client.leaveGame();
            }
            client.disconnect();
            if (clientRef.current === client) {
                clientRef.current = null;
            }
            if (!navigatingToDuelRef.current) {
                presence.setStatus("idle");
            }
        };
    }, [
        authToken,
        profileId,
        userName,
        normalizedRoomId,
        paramIsHost,
        autoStart,
        initialParamGameType,
        gameType,
        router,
    ]);

    // Debounced sync of quiz topic / flag questionCount / ttt rounds changes from Host -> DuelRoom DO
    useEffect(() => {
        if (!effectiveIsHost || (activeGameType !== "quiz" && activeGameType !== "flags" && activeGameType !== "ttt") || !hasEditedConfigRef.current) {
            return;
        }
        const timer = setTimeout(() => {
            clientRef.current?.updateConfig(
                activeGameType === "quiz"
                    ? {
                          gameType: "quiz",
                          quizTopic: topicInput.trim() || "General Knowledge",
                          questionCount,
                      }
                    : activeGameType === "ttt"
                      ? { gameType: "ttt", questionCount }
                      : { gameType: "flags", questionCount }
            );
        }, 200);
        return () => clearTimeout(timer);
    }, [topicInput, questionCount, effectiveIsHost, activeGameType]);

    // Web tab close: tell the room immediately (real teardown only, not a
    // bfcache freeze) instead of relying on the socket close alone.
    useEffect(() => {
        if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
        const onPageHide = (event: Event) => {
            if (!(event as { persisted?: boolean }).persisted) {
                clientRef.current?.leaveGame();
            }
        };
        window.addEventListener("pagehide", onPageHide);
        return () => window.removeEventListener("pagehide", onPageHide);
    }, []);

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
    }, [pulseScale]);

    const pulseStyle = useAnimatedStyle(() => ({
        transform: [{ scale: pulseScale.value }],
    }));

    const handleTopicChange = (value: string) => {
        hasEditedConfigRef.current = true;
        setTopicInput(value);
        setActiveTopic(value);
    };

    const handleQuestionCountChange = (count: number) => {
        hasEditedConfigRef.current = true;
        setQuestionCount(count);
        setActiveQuestionCount(count);
    };

    const handleStartGame = useCallback(() => {
        if (!userName || !clientRef.current) return;
        // Idempotent start: ignore double-taps and any autoStart/manual
        // overlap, and never (re)send once the server has left lobby
        // (stale lobby UI after the match started or finished).
        if (startSentRef.current) return;
        if (roomPhaseRef.current !== null && roomPhaseRef.current !== "lobby") return;
        startSentRef.current = true;

        const resolvedTopic = topicInput.trim() || "General Knowledge";
        if (activeGameType === "quiz") {
            setIsGenerating(true);
            setActiveTopic(resolvedTopic);
        }

        clientRef.current.startGame({
            gameType: activeGameType,
            quizTopic: activeGameType === "quiz" ? resolvedTopic : undefined,
            questionCount:
                activeGameType === "quiz" || activeGameType === "flags" || activeGameType === "ttt" ? questionCount : undefined,
        });
    }, [userName, activeGameType, topicInput, questionCount]);

    const handleLeaveLobby = useCallback(() => {
        clientRef.current?.leaveGame();
        router.replace("/");
    }, [router]);

    // Handle autostart for quick match matchmaking
    useEffect(() => {
        if (autoStart === "true" && effectiveIsHost && opponentName && !hasAutoStartedRef.current) {
            const timer = setTimeout(() => {
                if (!hasAutoStartedRef.current) {
                    hasAutoStartedRef.current = true;
                    handleStartGame();
                }
            }, 1500);
            return () => clearTimeout(timer);
        }
    }, [autoStart, effectiveIsHost, opponentName, handleStartGame]);

    const displayedTopic = effectiveIsHost ? topicInput : activeTopic;
    const displayedQuestionCount = effectiveIsHost ? questionCount : activeQuestionCount;

    const origin = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "";
    const shareUrl =
        Platform.OS === "web"
            ? `${origin}/lobby/${normalizedRoomId}?gameType=${activeGameType}`
            : Linking.createURL(`/lobby/${normalizedRoomId}`, {
                  queryParams: { gameType: activeGameType },
              });

    const handleCopy = async () => {
        await Clipboard.setStringAsync(shareUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleShare = async () => {
        const duelNames: Record<GameType, string> = {
            math: "Math",
            tug: "Math Tug of War",
            quiz: "AI Quiz",
            flags: "Flag Guessing",
            ttt: "Tic-Tac-Toe",
            sudoku: "Sudoku",
            unblock: "Unblock",
        };
        try {
            await Share.share({
                title: `${duelNames[activeGameType]} Duel`,
                message: `Join my ${duelNames[activeGameType]} Duel! Room code: ${normalizedRoomId}\nOr tap this link to join: ${shareUrl}`,
                url: shareUrl,
            });
        } catch {}
    };

    if (isLoading || !userName) {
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
                <View style={[styles.playerCard, { backgroundColor: colors.wrong, maxWidth: 340, width: "100%" }]}>
                    <Text style={[styles.playerName, { color: colors.white, textAlign: "center", flex: 1 }]}>
                        {roomError}
                    </Text>
                </View>
                <View style={{ width: "100%", maxWidth: 340 }}>
                    <CTAButton label="← BACK HOME" color="white" onPress={() => router.replace("/")} />
                </View>
            </View>
        );
    }

    if (isGenerating) {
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
                    GENERATING AI QUIZ...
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
                    TOPIC: &quot;{displayedTopic || "General Knowledge"}&quot;
                </Text>
                <Text
                    style={{
                        fontFamily: "Anton_400Regular",
                        color: colors.white + "50",
                        fontSize: 14,
                        marginTop: 16,
                    }}
                >
                    Creating custom DeepSeek questions 🧠
                </Text>
            </View>
        );
    }

    if (autoStart === "true") {
        return (
            <View style={{ flex: 1, backgroundColor: colors.bgBlack, justifyContent: "center", alignItems: "center" }}>
                <Animated.View style={pulseStyle}>
                    <Text style={{ fontFamily: "Anton_400Regular", color: colors.green, fontSize: 36 }}>
                        FINDING MATCH...
                    </Text>
                </Animated.View>
                <Text style={{ fontFamily: "Anton_400Regular", color: colors.white, fontSize: 20, marginTop: 16 }}>
                    ESTIMATED WAIT: {"<"} 10S
                </Text>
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
                <BackButton onPress={handleLeaveLobby} style={{ zIndex: 10 }} />
                <Animated.View
                    entering={FadeInDown.delay(100).duration(400)}
                    style={{ flex: 1, alignItems: "center", marginLeft: -48 }}
                >
                    <Text style={styles.headerTitle} numberOfLines={1}>
                        {activeGameType === "tug"
                            ? "TUG OF WAR LOBBY"
                            : activeGameType === "quiz"
                              ? "AI QUIZ LOBBY"
                              : activeGameType === "flags"
                                ? "FLAG GUESSING LOBBY"
                                : activeGameType === "ttt"
                                  ? "TIC TAC TOE LOBBY"
                                  : activeGameType === "sudoku"
                                    ? "SUDOKU LOBBY"
                                    : activeGameType === "unblock"
                                      ? "UNBLOCK LOBBY"
                                      : "MATH DUEL LOBBY"}
                    </Text>
                </Animated.View>
            </View>

            {/* Topic Selection & Length Card (Quiz topic / Flags setup) */}
            {(activeGameType === "quiz" || activeGameType === "flags") && (
                <Animated.View
                    entering={FadeInDown.delay(150).duration(400)}
                    style={{ width: "100%", maxWidth: 360, marginBottom: spacing.lg }}
                >
                    <View
                        style={[
                            styles.playerCard,
                            { backgroundColor: colors.white, flexDirection: "column", alignItems: "stretch", gap: 14 },
                        ]}
                    >
                        {/* Topic Header */}
                        <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 16 }}>
                            {activeGameType === "flags"
                                ? "🌍 FLAG GUESSING"
                                : effectiveIsHost
                                  ? "🧠 SET QUIZ TOPIC"
                                  : "🧠 QUIZ TOPIC"}
                        </Text>
                        {activeGameType === "flags" ? (
                            <View style={styles.topicDisplayContainer}>
                                <Text style={styles.topicDisplayText}>
                                    GUESS THE COUNTRY FROM ITS FLAG 🏳️
                                </Text>
                            </View>
                        ) : effectiveIsHost ? (
                            <View style={{ gap: 8 }}>
                                <TextInput
                                    value={topicInput}
                                    onChangeText={handleTopicChange}
                                    placeholder="e.g. Science, Pop Culture, Anime"
                                    placeholderTextColor={colors.black + "50"}
                                    style={styles.topicInput}
                                    maxLength={30}
                                />
                                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                                    {["Science", "History", "Pop Culture", "Gaming"].map((suggestion) => (
                                        <TouchableOpacity
                                            key={suggestion}
                                            onPress={() => handleTopicChange(suggestion)}
                                            style={{
                                                backgroundColor:
                                                    topicInput === suggestion ? colors.blue : colors.offwhite,
                                                borderWidth: 1.5,
                                                borderColor: colors.black,
                                                borderRadius: layout.borderRadius.pill,
                                                paddingHorizontal: 10,
                                                paddingVertical: 4,
                                            }}
                                        >
                                            <Text
                                                style={{
                                                    fontFamily: "Anton_400Regular",
                                                    fontSize: 11,
                                                    color: colors.black,
                                                }}
                                            >
                                                {suggestion.toUpperCase()}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            </View>
                        ) : (
                            <View style={styles.topicDisplayContainer}>
                                <Text style={styles.topicDisplayText}>{displayedTopic}</Text>
                            </View>
                        )}

                        {/* Question Count Selector (Host) or Display (Guest) */}
                        <View
                            style={{
                                borderTopWidth: 1.5,
                                borderTopColor: colors.black + "20",
                                paddingTop: 10,
                                gap: 8,
                            }}
                        >
                            <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14 }}>
                                🎯 NUMBER OF QUESTIONS: {activeGameType === "flags" ? 100 : displayedQuestionCount}
                            </Text>
                            {activeGameType === "flags" ? (
                                // Flags always deal from the fixed 100-question seeded pool.
                                <View
                                    style={{
                                        backgroundColor: colors.offwhite,
                                        borderWidth: 1.5,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.md,
                                        paddingVertical: 6,
                                        paddingHorizontal: 12,
                                        alignItems: "center",
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize: 13,
                                            color: colors.black,
                                        }}
                                    >
                                        100 QUESTIONS MATCH
                                    </Text>
                                </View>
                            ) : effectiveIsHost ? (
                                <View style={{ flexDirection: "row", gap: 8 }}>
                                    {[15, 20, 25, 30].map((count) => {
                                        const isSelected = questionCount === count;
                                        return (
                                            <TouchableOpacity
                                                key={count}
                                                onPress={() => handleQuestionCountChange(count)}
                                                style={{
                                                    flex: 1,
                                                    backgroundColor: isSelected ? colors.green : colors.offwhite,
                                                    borderWidth: 2,
                                                    borderColor: colors.black,
                                                    borderRadius: layout.borderRadius.md,
                                                    paddingVertical: 6,
                                                    alignItems: "center",
                                                    shadowColor: colors.black,
                                                    shadowOffset: {
                                                        width: isSelected ? 2 : 0,
                                                        height: isSelected ? 2 : 0,
                                                    },
                                                    shadowOpacity: 1,
                                                    shadowRadius: 0,
                                                }}
                                            >
                                                <Text
                                                    style={{
                                                        fontFamily: "Anton_400Regular",
                                                        fontSize: 14,
                                                        color: colors.black,
                                                    }}
                                                >
                                                    {count}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            ) : (
                                <View
                                    style={{
                                        backgroundColor: colors.offwhite,
                                        borderWidth: 1.5,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.md,
                                        paddingVertical: 6,
                                        paddingHorizontal: 12,
                                        alignItems: "center",
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize: 13,
                                            color: colors.black,
                                        }}
                                    >
                                        {displayedQuestionCount} QUESTIONS MATCH
                                    </Text>
                                </View>
                            )}
                        </View>
                    </View>
                </Animated.View>
            )}

            {/* Tic Tac Toe rounds card */}
            {activeGameType === "ttt" && (
                <Animated.View
                    entering={FadeInDown.delay(150).duration(400)}
                    style={{ width: "100%", maxWidth: 360, marginBottom: spacing.lg }}
                >
                    <View
                        style={[
                            styles.playerCard,
                            { backgroundColor: colors.white, flexDirection: "column", alignItems: "stretch", gap: 14 },
                        ]}
                    >
                        <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 16 }}>
                            ❌⭕ TIC TAC TOE
                        </Text>
                        <View style={styles.topicDisplayContainer}>
                            <Text style={styles.topicDisplayText}>THREE IN A ROW WINS THE ROUND</Text>
                        </View>
                        <View
                            style={{
                                borderTopWidth: 1.5,
                                borderTopColor: colors.black + "20",
                                paddingTop: 10,
                                gap: 8,
                            }}
                        >
                            <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14 }}>
                                🎯 ROUNDS: {displayedQuestionCount}
                            </Text>
                            {effectiveIsHost ? (
                                <View style={{ flexDirection: "row", gap: 8 }}>
                                    {[1, 3, 5, 7].map((count) => {
                                        const isSelected = questionCount === count;
                                        return (
                                            <TouchableOpacity
                                                key={count}
                                                onPress={() => handleQuestionCountChange(count)}
                                                style={{
                                                    flex: 1,
                                                    backgroundColor: isSelected ? colors.green : colors.offwhite,
                                                    borderWidth: 2,
                                                    borderColor: colors.black,
                                                    borderRadius: layout.borderRadius.md,
                                                    paddingVertical: 6,
                                                    alignItems: "center",
                                                    shadowColor: colors.black,
                                                    shadowOffset: {
                                                        width: isSelected ? 2 : 0,
                                                        height: isSelected ? 2 : 0,
                                                    },
                                                    shadowOpacity: 1,
                                                    shadowRadius: 0,
                                                }}
                                            >
                                                <Text
                                                    style={{
                                                        fontFamily: "Anton_400Regular",
                                                        fontSize: 14,
                                                        color: colors.black,
                                                    }}
                                                >
                                                    {count}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            ) : (
                                <View
                                    style={{
                                        backgroundColor: colors.offwhite,
                                        borderWidth: 1.5,
                                        borderColor: colors.black,
                                        borderRadius: layout.borderRadius.md,
                                        paddingVertical: 6,
                                        paddingHorizontal: 12,
                                        alignItems: "center",
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily: "Anton_400Regular",
                                            fontSize: 13,
                                            color: colors.black,
                                        }}
                                    >
                                        BEST OF {displayedQuestionCount} ROUNDS
                                    </Text>
                                </View>
                            )}
                        </View>
                    </View>
                </Animated.View>
            )}

            {/* QR Code and Room Code (Only for Host) */}
            {effectiveIsHost && (
                <Animated.View
                    entering={FadeInDown.delay(200).duration(400)}
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        width: "100%",
                        maxWidth: 360,
                        marginBottom: spacing.lg,
                        gap: 16,
                    }}
                >
                    {/* QR Code (Left) */}
                    <View style={styles.qrContainer}>
                        <QRCode
                            value={normalizedRoomId || "none"}
                            size={120}
                            color={colors.black}
                            backgroundColor={colors.white}
                        />
                    </View>

                    {/* Room Code & Actions (Right) */}
                    <View style={{ flex: 1, gap: 8 }}>
                        {/* Room Code */}
                        <View style={[styles.codeContainer, { borderRadius: layout.borderRadius.pill }]}>
                            <Text style={styles.codeText}>{normalizedRoomId}</Text>
                        </View>

                        {/* Copy Button */}
                        <TouchableOpacity
                            onPress={handleCopy}
                            activeOpacity={0.7}
                            style={[
                                styles.actionButton,
                                { backgroundColor: colors.white, borderRadius: layout.borderRadius.pill },
                            ]}
                        >
                            <Text style={styles.actionButtonText}>{copied ? "COPIED ✅" : "COPY"}</Text>
                        </TouchableOpacity>

                        {/* Share Button */}
                        <TouchableOpacity
                            onPress={handleShare}
                            activeOpacity={0.7}
                            style={[
                                styles.actionButton,
                                { backgroundColor: colors.purple, borderRadius: layout.borderRadius.pill },
                            ]}
                        >
                            <Text style={styles.actionButtonText}>SHARE 🚀</Text>
                        </TouchableOpacity>
                    </View>
                </Animated.View>
            )}

            {/* Players */}
            <Animated.View
                entering={FadeInUp.delay(300).duration(400)}
                style={{ width: "100%", maxWidth: 340, gap: 12, marginBottom: spacing.xl }}
            >
                {/* Player 1 (You) */}
                <View style={[styles.playerCard, { backgroundColor: colors.green }]}>
                    <View style={[styles.avatar, { backgroundColor: colors.white }]}>
                        <Text style={styles.avatarText}>{(userName || "P").charAt(0).toUpperCase()}</Text>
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
                                <Text style={styles.avatarText}>{opponentName.charAt(0).toUpperCase()}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.playerName}>{opponentName}</Text>
                                <Text style={styles.playerStatus}>CONNECTED</Text>
                            </View>
                        </>
                    ) : (
                        <>
                            <Animated.View
                                style={[
                                    styles.avatar,
                                    { backgroundColor: colors.offwhite, borderStyle: "dashed" },
                                    pulseStyle,
                                ]}
                            >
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
            {effectiveIsHost && (
                <Animated.View
                    entering={FadeInUp.delay(400).duration(400)}
                    style={{ width: "100%", maxWidth: 340 }}
                >
                    <CTAButton
                        label="🚀 START DUEL"
                        color="green"
                        disabled={!opponentName}
                        onPress={handleStartGame}
                    />
                </Animated.View>
            )}

            {!effectiveIsHost && (
                <Animated.View entering={FadeInUp.delay(400).duration(400)}>
                    <View style={[styles.playerCard, { backgroundColor: colors.yellow }]}>
                        <Text style={[styles.playerName, { textAlign: "center" }]}>WAITING FOR HOST... ⏳</Text>
                    </View>
                </Animated.View>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    headerTitle: {
        fontFamily: "Anton_400Regular",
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
        fontFamily: "Anton_400Regular",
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
        fontFamily: "Anton_400Regular",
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
        fontFamily: "Anton_400Regular",
        fontSize: 28,
        color: colors.black,
    },
    playerName: {
        color: colors.black,
        fontSize: 24,
        fontFamily: "Anton_400Regular",
    },
    playerStatus: {
        color: colors.black,
        fontSize: 14,
        fontFamily: "Anton_400Regular",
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
        fontFamily: "Anton_400Regular",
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
        fontFamily: "Anton_400Regular",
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
