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
        return <View style={{ flex: 1, backgroundColor: "#0f172a" }} />;
    }

    if (autoStart === "true") {
        return (
            <View style={{ flex: 1, backgroundColor: "#0f172a", justifyContent: "center", alignItems: "center" }}>
                <Animated.View style={pulseStyle}>
                    <Text style={{ color: "#a3e635", fontSize: 28, fontWeight: "900", letterSpacing: 2 }}>FINDING MATCH...</Text>
                </Animated.View>
                <Text style={{ color: "#94a3b8", fontSize: 16, marginTop: 16, fontWeight: "600" }}>Estimated wait: {"<"} 10s</Text>
            </View>
        );
    }

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: "#0f172a" }}
            contentContainerStyle={{
                flexGrow: 1,
                alignItems: "center",
                paddingHorizontal: 24,
                paddingTop: 64,
                paddingBottom: 40,
            }}
        >
            {/* Header */}
            <View style={{ width: "100%", flexDirection: "row", alignItems: "center", marginBottom: 32 }}>
                <TouchableOpacity onPress={() => router.replace("/")} style={{ padding: 12, backgroundColor: "#1e293b", borderRadius: 20, zIndex: 10 }}>
                    <Ionicons name="arrow-back" size={24} color="#f8fafc" />
                </TouchableOpacity>
                <Animated.View entering={FadeInDown.delay(100).springify()} style={{ flex: 1, alignItems: "center", marginLeft: -48 }}>
                    <Text style={{ fontSize: 32, fontWeight: "900", color: "#f8fafc", textAlign: "center" }}>
                        Duel Lobby
                    </Text>
                </Animated.View>
            </View>

            {/* QR Code and Room Code (Only for Host) */}
            {isHost === "true" && (
                <Animated.View entering={FadeInDown.delay(200).springify()} style={{ flexDirection: "row", alignItems: "center", width: "100%", maxWidth: 360, marginBottom: 32, gap: 20 }}>
                    {/* QR Code (Left) */}
                    <View style={{ backgroundColor: "#fff", borderRadius: 24, padding: 16, borderWidth: 4, borderColor: "#3b82f6", borderBottomWidth: 8, shadowColor: "#3b82f6", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.3, shadowRadius: 20, elevation: 6 }}>
                        <QRCode value={roomId || "none"} size={110} color="#0f172a" backgroundColor="#fff" />
                    </View>
                    
                    {/* Room Code & Actions (Right) */}
                    <View style={{ flex: 1, gap: 12 }}>
                        {/* Room Code */}
                        <View style={{ backgroundColor: "#1e293b", borderRadius: 16, paddingVertical: 12, borderWidth: 2, borderColor: "#334155", borderBottomWidth: 4, borderBottomColor: "#404040", alignItems: "center" }}>
                            <Text style={{ color: "#a3e635", fontSize: 22, fontWeight: "900", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", letterSpacing: 4 }}>
                                {roomId}
                            </Text>
                        </View>

                        {/* Copy Button */}
                        <TouchableOpacity onPress={handleCopy} activeOpacity={0.7} style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#1e293b", paddingVertical: 12, borderRadius: 16, borderWidth: 2, borderColor: "#334155", borderBottomWidth: 4, borderBottomColor: "#404040" }}>
                            <Ionicons name={copied ? "checkmark-circle" : "copy"} size={18} color={copied ? "#a3e635" : "#f8fafc"} />
                            <Text style={{ color: copied ? "#a3e635" : "#f8fafc", marginLeft: 6, fontWeight: "900", fontSize: 14 }}>
                                {copied ? "Copied" : "Copy"}
                            </Text>
                        </TouchableOpacity>

                        {/* Share Button */}
                        <TouchableOpacity onPress={handleShare} activeOpacity={0.7} style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#3b82f6", paddingVertical: 12, borderRadius: 16, borderWidth: 2, borderColor: "#3b82f6", borderBottomWidth: 4, borderBottomColor: "#1d4ed8" }}>
                            <Ionicons name="share-social" size={18} color="#fff" />
                            <Text style={{ color: "#fff", marginLeft: 6, fontWeight: "900", fontSize: 14 }}>
                                Share
                            </Text>
                        </TouchableOpacity>
                    </View>
                </Animated.View>
            )}

            {/* Players */}
            <Animated.View entering={FadeInUp.delay(300).springify()} style={{ width: "100%", maxWidth: 340, gap: 16, marginBottom: 40 }}>
                {/* Player 1 (You) */}
                <View style={{ backgroundColor: "#1e293b", borderRadius: 24, padding: 20, borderWidth: 2, borderColor: "#a3e635", borderBottomWidth: 6, borderBottomColor: "#65a30d", flexDirection: "row", alignItems: "center", gap: 16 }}>
                    <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(163, 230, 53, 0.2)", justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: "#a3e635" }}>
                        <Text style={{ fontSize: 24 }}>🧑</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: "#f8fafc", fontSize: 20, fontWeight: "900" }}>{userName}</Text>
                        <Text style={{ color: "#a3e635", fontSize: 14, fontWeight: "800", marginTop: 4 }}>● Ready</Text>
                    </View>
                    <Text style={{ color: "#94a3b8", fontSize: 14, fontWeight: "900", textTransform: "uppercase", backgroundColor: "#0f172a", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12 }}>You</Text>
                </View>

                {/* VS */}
                <View style={{ alignItems: "center", zIndex: 10, marginVertical: -24 }}>
                    <View style={{ backgroundColor: "#0f172a", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, borderWidth: 2, borderColor: "#334155" }}>
                        <Text style={{ color: "#f59e0b", fontSize: 20, fontWeight: "900" }}>VS</Text>
                    </View>
                </View>

                {/* Player 2 (Opponent) */}
                <View style={{ backgroundColor: "#1e293b", borderRadius: 24, padding: 20, borderWidth: 2, borderColor: opponentName ? "#ec4899" : "#334155", borderBottomWidth: 6, borderBottomColor: opponentName ? "#be185d" : "#404040", flexDirection: "row", alignItems: "center", gap: 16 }}>
                    {opponentName ? (
                        <>
                            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(236, 72, 153, 0.2)", justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: "#ec4899" }}>
                                <Text style={{ fontSize: 24 }}>👤</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: "#f8fafc", fontSize: 20, fontWeight: "900" }}>{opponentName}</Text>
                                <Text style={{ color: "#ec4899", fontSize: 14, fontWeight: "800", marginTop: 4 }}>● Connected</Text>
                            </View>
                        </>
                    ) : (
                        <>
                            <Animated.View style={[{ width: 56, height: 56, borderRadius: 28, backgroundColor: "#0f172a", justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: "#334155", borderStyle: "dashed" }, pulseStyle]}>
                                <Ionicons name="hourglass" size={24} color="#94a3b8" />
                            </Animated.View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: "#94a3b8", fontSize: 20, fontWeight: "900" }}>Waiting...</Text>
                                <Text style={{ color: "#64748b", fontSize: 14, fontWeight: "800", marginTop: 4 }}>○ Not connected</Text>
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
                        activeOpacity={0.7}
                        disabled={!opponentName}
                    >
                        <View style={{ backgroundColor: "#a3e635", borderRadius: 20, paddingVertical: 20, alignItems: "center", borderWidth: 2, borderColor: "#a3e635", borderBottomWidth: 8, borderBottomColor: "#65a30d", opacity: opponentName ? 1 : 0.5, shadowColor: "#a3e635", shadowOffset: { width: 0, height: 8 }, shadowOpacity: opponentName ? 0.4 : 0, shadowRadius: 20 }}>
                            <Text style={{ color: "#0f172a", fontSize: 22, fontWeight: "900" }}>🚀 Start Duel!</Text>
                        </View>
                    </TouchableOpacity>
                </Animated.View>
            )}

            {isHost !== "true" && (
                <Animated.View entering={FadeInUp.delay(400).springify()}>
                    <View style={{ backgroundColor: "#1e293b", paddingHorizontal: 24, paddingVertical: 16, borderRadius: 20, borderWidth: 2, borderColor: "#334155" }}>
                        <Text style={{ color: "#f8fafc", fontSize: 16, fontWeight: "800", textAlign: "center" }}>
                            Waiting for host to start... ⏳
                        </Text>
                    </View>
                </Animated.View>
            )}
        </ScrollView>
    );
}
