import { useEffect, useCallback, useState } from "react";
import {
    View,
    Text,
    TouchableOpacity,
    Share,
    Platform,
    ScrollView,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { db } from "@/lib/db";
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

export default function LobbyScreen() {
    const { roomId, isHost, autoStart } = useLocalSearchParams<{
        roomId: string;
        isHost: string;
        autoStart?: string;
    }>();
    const router = useRouter();
    const [copied, setCopied] = useState(false);
    const [userName, setUserName] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        const checkName = async () => {
            try {
                const storedName = await AsyncStorage.getItem("userName");
                if (storedName) {
                    setUserName(storedName);
                } else {
                    router.replace({
                        pathname: "/",
                        params: { redirectRoomId: roomId }
                    });
                }
            } catch {
                router.replace({
                    pathname: "/",
                    params: { redirectRoomId: roomId }
                });
            } finally {
                setIsLoading(false);
            }
        };
        checkName();
    }, [roomId, router]);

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

    useEffect(() => {
        if (userName && myPresence?.name !== userName) {
            publishPresence({ name: userName });
        }
    }, [userName, myPresence?.name, publishPresence]);

    const publishStartGame = db.rooms.usePublishTopic(room, "startGame");

    db.rooms.useTopicEffect(room, "startGame", (data) => {
        if (!userName) return;
        router.replace({
            pathname: "/duel/[roomId]",
            params: {
                roomId: roomId!,
                name: userName,
                startedAt: String(data.startedAt),
            },
        });
    });

    const peerList = Object.entries(peers);
    const opponentEntry = peerList[0];
    const opponentName = opponentEntry ? opponentEntry[1].name : null;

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

    const handleStartGame = useCallback(() => {
        if (!userName) return;
        // 3 second countdown
        const startedAt = Date.now() + 3000;
        publishStartGame({ startedAt });
        router.replace({
            pathname: "/duel/[roomId]",
            params: {
                roomId: roomId!,
                name: userName,
                startedAt: String(startedAt),
            },
        });
    }, [publishStartGame, roomId, userName, router]);

    // Handle autostart for quick match bot-like experience
    useEffect(() => {
        if (autoStart === "true" && isHost === "true") {
            setTimeout(() => {
                handleStartGame();
            }, 2000);
        }
    }, [autoStart, isHost, handleStartGame]);

    const origin = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "";
    const shareUrl = Platform.OS === "web"
        ? `${origin}/lobby/${roomId}`
        : Linking.createURL(`/lobby/${roomId}`);

    const handleCopy = async () => {
        await Clipboard.setStringAsync(shareUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleShare = async () => {
        try {
            await Share.share({
                title: "Math Duel",
                message: `Join my Math Duel! Room code: ${roomId}\nOr tap this link to join: ${shareUrl}`,
                url: shareUrl,
            });
        } catch { }
    };

    if (isLoading || !userName) {
        return <View style={{ flex: 1, backgroundColor: "#000" }} />;
    }

    if (autoStart === "true") {
        return (
            <View style={{ flex: 1, backgroundColor: "#09090b", justifyContent: "center", alignItems: "center" }}>
                <Animated.View style={pulseStyle}>
                    <Text style={{ color: "#22cc88", fontSize: 24, fontWeight: "900", letterSpacing: 2 }}>FINDING MATCH...</Text>
                </Animated.View>
                <Text style={{ color: "#71717a", fontSize: 13, marginTop: 12 }}>Estimated wait: {"<"} 10s</Text>
            </View>
        );
    }

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: "#000" }}
            contentContainerStyle={{
                flexGrow: 1,
                justifyContent: "center",
                alignItems: "center",
                paddingHorizontal: 24,
            }}
        >
            {/* Header */}
            <View style={{ width: "100%", flexDirection: "row", alignItems: "center", marginBottom: 16 }}>
                <TouchableOpacity onPress={() => router.replace("/")} style={{ padding: 8, zIndex: 10 }}>
                    <Ionicons name="arrow-back" size={28} color="#fff" />
                </TouchableOpacity>
                <Animated.View entering={FadeInDown.delay(100).springify()} style={{ flex: 1, alignItems: "center", marginLeft: -44 }}>
                    <Text style={{ fontSize: 28, fontWeight: "900", color: "#fff", textAlign: "center" }}>
                        Duel Lobby
                    </Text>
                </Animated.View>
            </View>

            {/* QR Code and Room Code (Only for Host) */}
            {isHost === "true" && (
                <>
                    {/* QR Code */}
                    <Animated.View entering={FadeInDown.delay(250).springify()} style={{ alignItems: "center", marginBottom: 4 }}>
                        <View style={{ backgroundColor: "#fff", borderRadius: 24, padding: 20, shadowColor: "#22cc88", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.15, shadowRadius: 20, elevation: 6 }}>
                            <QRCode value={roomId || "none"} size={120} color="#09090b" backgroundColor="#fff" />
                        </View>
                    </Animated.View>
                    {/* Room Code */}
                    <Animated.View entering={FadeInDown.delay(200).springify()} style={{ marginBottom: 32, alignItems: "center", width: "100%" }}>
                        <View style={{ backgroundColor: "#18181b", borderRadius: 16, marginTop: 2, paddingHorizontal: 24, paddingVertical: 12, borderWidth: 1.5, borderColor: "#27272a", flexDirection: "row", alignItems: "center", gap: 10 }}>
                            <Text style={{ color: "#22cc88", fontSize: 24, fontWeight: "900", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", letterSpacing: 4 }}>
                                {roomId}
                            </Text>
                        </View>

                        {/* Copy and Share buttons */}
                        <View style={{ flexDirection: "row", gap: 16, marginTop: 16, width: "100%", maxWidth: 340, justifyContent: "center" }}>
                            <TouchableOpacity onPress={handleCopy} activeOpacity={0.7} style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#27272a", paddingVertical: 12, borderRadius: 12 }}>
                                <Ionicons name={copied ? "checkmark" : "copy"} size={20} color={copied ? "#22cc88" : "#fff"} />
                                <Text style={{ color: copied ? "#22cc88" : "#fff", marginLeft: 8, fontWeight: "700", fontSize: 16 }}>
                                    {copied ? "Copied!" : "Copy Link"}
                                </Text>
                            </TouchableOpacity>

                            <TouchableOpacity onPress={handleShare} activeOpacity={0.7} style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#22cc88", paddingVertical: 12, borderRadius: 12 }}>
                                <Ionicons name="share-social" size={20} color="#000" />
                                <Text style={{ color: "#000", marginLeft: 8, fontWeight: "800", fontSize: 16 }}>
                                    Share
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </Animated.View>
                </>
            )}

            {/* Players */}
            <Animated.View entering={FadeInUp.delay(300).springify()} style={{ width: "100%", maxWidth: 340, gap: 16, marginBottom: 32 }}>
                {/* Player 1 (You) */}
                <View style={{ backgroundColor: "#18181b", borderRadius: 20, padding: 20, borderWidth: 1.5, borderColor: "#22cc88", flexDirection: "row", alignItems: "center", gap: 16 }}>
                    <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "#6ee7b7", justifyContent: "center", alignItems: "center" }}>
                        <Ionicons name="person" size={24} color="#064e3b" />
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: "#fff", fontSize: 18, fontWeight: "800" }}>{userName}</Text>
                        <Text style={{ color: "#10b981", fontSize: 12, fontWeight: "700", marginTop: 2 }}>● Ready</Text>
                    </View>
                    <Text style={{ color: "#52525b", fontSize: 12, fontWeight: "800", textTransform: "uppercase" }}>You</Text>
                </View>

                {/* VS */}
                <Text style={{ color: "#3f3f46", fontSize: 20, fontWeight: "900", textAlign: "center" }}>VS</Text>

                {/* Player 2 (Opponent) */}
                <View style={{ backgroundColor: "#18181b", borderRadius: 20, padding: 20, borderWidth: 1.5, borderColor: opponentName ? "#ef4444" : "#27272a", flexDirection: "row", alignItems: "center", gap: 16 }}>
                    {opponentName ? (
                        <>
                            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "#fca5a5", justifyContent: "center", alignItems: "center" }}>
                                <Ionicons name="person" size={24} color="#7f1d1d" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: "#fff", fontSize: 18, fontWeight: "800" }}>{opponentName}</Text>
                                <Text style={{ color: "#10b981", fontSize: 12, fontWeight: "700", marginTop: 2 }}>● Connected</Text>
                            </View>
                        </>
                    ) : (
                        <>
                            <Animated.View style={[{ width: 48, height: 48, borderRadius: 24, backgroundColor: "#27272a", justifyContent: "center", alignItems: "center" }, pulseStyle]}>
                                <Ionicons name="hourglass" size={20} color="#71717a" />
                            </Animated.View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: "#d4d4d8", fontSize: 18, fontWeight: "800" }}>Waiting...</Text>
                                <Text style={{ color: "#71717a", fontSize: 12, fontWeight: "600", marginTop: 2 }}>○ Not connected</Text>
                            </View>
                        </>
                    )}
                </View>
            </Animated.View>

            {/* Start Button */}
            {isHost === "true" && (
                <Animated.View entering={FadeInUp.delay(400).springify()} style={{ width: "100%", maxWidth: 340 }}>
                    <TouchableOpacity
                        onPress={handleStartGame}
                        activeOpacity={0.85}
                        disabled={!opponentName}
                    >
                        <View style={{ backgroundColor: "#22cc88", borderRadius: 16, paddingVertical: 18, alignItems: "center", shadowColor: "#22cc88", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.3, shadowRadius: 16, elevation: 8, opacity: opponentName ? 1 : 0.4 }}>
                            <Text style={{ color: "#fff", fontSize: 18, fontWeight: "700" }}>🚀 Start Duel!</Text>
                        </View>
                    </TouchableOpacity>
                </Animated.View>
            )}

            {isHost !== "true" && (
                <Animated.View entering={FadeInUp.delay(400).springify()}>
                    <Text style={{ color: "#a1a1aa", fontSize: 14, fontWeight: "600", textAlign: "center" }}>
                        Waiting for host to start the duel...
                    </Text>
                </Animated.View>
            )}
        </ScrollView>
    );
}
