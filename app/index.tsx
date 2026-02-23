import { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Modal,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { id } from "@instantdb/react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInUp,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from '@react-native-async-storage/async-storage';

export default function HomeScreen() {
  const router = useRouter();
  const { redirectRoomId } = useLocalSearchParams<{ redirectRoomId?: string }>();
  const [isLoaded, setIsLoaded] = useState(false);
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [screenState, setScreenState] = useState<"onboarding" | "choose" | "join">("onboarding");
  const [showScanner, setShowScanner] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    const loadData = async () => {
      try {
        const storedName = await AsyncStorage.getItem("userName");
        if (storedName) {
          setName(storedName);
          if (redirectRoomId) {
            router.replace({
              pathname: "/lobby/[roomId]",
              params: { roomId: redirectRoomId, isHost: "false" },
            });
          } else {
            setScreenState("choose");
          }
        } else {
          setScreenState("onboarding");
        }
      } catch (err) {
        setScreenState("onboarding");
      } finally {
        setIsLoaded(true);
      }
    };
    loadData();
  }, []);

  const handleSaveName = async () => {
    if (!name.trim()) return;
    try {
      await AsyncStorage.setItem("userName", name.trim());
      if (redirectRoomId) {
        router.replace({
          pathname: "/lobby/[roomId]",
          params: { roomId: redirectRoomId, isHost: "false" },
        });
      } else {
        setScreenState("choose");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreate = () => {
    if (!name.trim()) return;
    const roomId = id().slice(0, 8);
    router.push({
      pathname: "/lobby/[roomId]",
      params: { roomId, isHost: "true" },
    });
  };

  const handleJoin = () => {
    if (!name.trim() || !joinCode.trim()) return;
    router.push({
      pathname: "/lobby/[roomId]",
      params: { roomId: joinCode.trim(), isHost: "false" },
    });
  };

  const handleOpenScanner = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) return;
    }
    setScanned(false);
    setShowScanner(true);
  };

  const handleBarCodeScanned = ({ data }: { type: string; data: string }) => {
    if (scanned) return;
    setScanned(true);
    setShowScanner(false);
    const code = data.trim();
    if (code) {
      setJoinCode(code);
      router.push({
        pathname: "/lobby/[roomId]",
        params: { roomId: code, isHost: "false" },
      });
    }
  };

  if (!isLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: "#000", justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator size="large" color="#22cc88" />
      </View>
    );
  }

  if (screenState === "onboarding") {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, backgroundColor: "#000" }}>
        <View style={{ flex: 1, paddingHorizontal: 24, justifyContent: "center" }}>
          <Animated.View entering={FadeInDown.delay(100).springify()} style={{ marginBottom: 32 }}>
            <Text style={{ fontSize: 40, fontWeight: "700", color: "#fff", letterSpacing: -1, marginBottom: 8 }}>
              Welcome to <Text style={{ color: "#22cc88" }}>Duellify</Text>
            </Text>
            <Text style={{ fontSize: 16, color: "#71717a" }}>
              What should we call you?
            </Text>
          </Animated.View>

          <Animated.View entering={FadeInUp.delay(200).springify()}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Enter your name..."
              placeholderTextColor="#52525b"
              maxLength={16}
              style={[styles.input, { marginBottom: 24 }]}
            />
            <TouchableOpacity onPress={handleSaveName} activeOpacity={0.8} disabled={!name.trim()} >
              <View style={[styles.button, styles.primaryButton, { opacity: name.trim() ? 1 : 0.4 }]}>
                <Text style={styles.primaryButtonText}>Continue</Text>
              </View>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    );
  }

  if (screenState === "choose") {
    return (
      <View style={{ flex: 1, backgroundColor: "#000", paddingHorizontal: 24, paddingTop: 64 }}>
        {/* Profile Header */}
        <Animated.View entering={FadeInDown.delay(50).springify()} style={{ flexDirection: "row", alignItems: "center", marginBottom: 32 }}>
          <TouchableOpacity onPress={() => setScreenState("onboarding")} activeOpacity={0.7} style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#6ee7b7", justifyContent: "center", alignItems: "center", position: "relative" }}>
              <Ionicons name="person" size={20} color="#064e3b" />
              {/* Online Indicator */}
              <View style={{ position: "absolute", bottom: 0, right: 0, width: 12, height: 12, borderRadius: 6, backgroundColor: "#22cc88", borderWidth: 2, borderColor: "#09090b" }} />
            </View>
            <View style={{ marginLeft: 12 }}>
              <Text style={{ color: "#52525b", fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1.5 }}>Welcome Back,</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>{name}</Text>
                <Ionicons name="pencil" size={12} color="#71717a" style={{ marginTop: 2 }} />
              </View>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Title */}
        <Animated.View entering={FadeInDown.delay(100).springify()} style={{ marginBottom: 32 }}>
          <Text style={{ fontSize: 36, fontWeight: "700", color: "#fff", letterSpacing: -1 }}>
            Choose Your
          </Text>
          <Text style={{ fontSize: 36, fontWeight: "700", color: "#22cc88", letterSpacing: -0.5, marginTop: -4 }}>
            Duel
          </Text>
        </Animated.View>

        {/* Math Duel Card */}
        <Animated.View entering={FadeInDown.delay(150).springify()}>
          <TouchableOpacity onPress={() => setScreenState("join")} activeOpacity={0.8} style={styles.card}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: "#22cc88", fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 1.5, marginBottom: 4 }}>Fast-Paced</Text>
                <Text style={{ color: "#fff", fontSize: 22, fontWeight: "700", marginBottom: 4 }}>Math Duel</Text>
                <Text style={{ color: "#71717a", fontSize: 13, lineHeight: 18 }}>Outsmart rivals in calculation</Text>
              </View>
              <View style={[styles.iconBox, { shadowColor: "#22cc88", shadowOpacity: 0.2, shadowRadius: 10 }]}>
                <Ionicons name="flash" size={20} color="#22cc88" />
              </View>
            </View>
            {/* <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ flexDirection: "row" }}>
                <View style={[styles.miniAvatar, { backgroundColor: "#6ee7b7", zIndex: 2 }]} />
                <View style={[styles.miniAvatar, { backgroundColor: "#fff", marginLeft: -8, zIndex: 1 }]} />
              </View>
              <Text style={{ color: "#71717a", fontSize: 10, fontWeight: "700", marginLeft: 8, letterSpacing: 0.5 }}>1.2K PLAYERS ONLINE</Text>
            </View> */}
          </TouchableOpacity>
        </Animated.View>

        {/* Flag Guessing Card */}
        <Animated.View entering={FadeInDown.delay(200).springify()}>
          <View style={[styles.card, { opacity: 0.5 }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: "#22cc88", fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 1.5, marginBottom: 4 }}>Fast-Paced</Text>
                <Text style={{ color: "#fff", fontSize: 22, fontWeight: "800", marginBottom: 4 }}>Flag Guessing</Text>
                <Text style={{ color: "#71717a", fontSize: 13, lineHeight: 18 }}>Identify flags from around the world</Text>
              </View>
              <View style={styles.iconBox}>
                <Ionicons name="earth" size={20} color="#22cc88" />
              </View>
            </View>
          </View>
        </Animated.View>
      </View>
    );
  }

  // "join" state handles Create Room / Join Room explicitly
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={{ flex: 1, backgroundColor: "#000" }}
    >
      <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 64 }}>
        <TouchableOpacity onPress={() => setScreenState("choose")} style={{ alignSelf: "flex-start", padding: 8, marginBottom: 24, zIndex: 10, marginLeft: -8 }}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>

        <Animated.View entering={FadeIn.springify()} style={{ marginBottom: 32 }}>
          <Text style={{ fontSize: 32, fontWeight: "700", color: "#fff" }}>
            Play with a friend
          </Text>
        </Animated.View>
        <Animated.View entering={FadeIn.springify()}>
          {/* label */}
          <View className="bg-[#0f0f10] p-4 rounded-xl">
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 }}>
              <Text style={{ color: "#71717a", fontSize: 20, fontWeight: "700" }}>Host a duel</Text>
            </View>
            <View >
              <TouchableOpacity onPress={handleCreate} activeOpacity={0.85}>
                <View style={[styles.button, styles.primaryButton]}>
                  <Text style={styles.primaryButtonText}>🎮 Create Room</Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
          <View className="flex-row items-center gap-2">
            <View className="flex-1 h-px bg-gray-800" />
            <Text className="text-gray-500 text-xs font-bold">OR</Text>
            <View className="flex-1 h-px bg-gray-800" />
          </View>

          {/* label */}
          <View className="bg-[#0f0f10] p-4 rounded-xl">
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 }}>
              <Text style={{ color: "#71717a", fontSize: 20, fontWeight: "700" }}>Join a duel</Text>
            </View>
            <TouchableOpacity onPress={handleOpenScanner} activeOpacity={0.85}>
              <View style={[styles.button, styles.outlineButton]}>
                <Text style={styles.outlineButtonText}>Scan QR Code</Text>
              </View>
            </TouchableOpacity>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 8 }}>
              <View style={{ flex: 1, height: 1, backgroundColor: "#27272a" }} />
              <Text style={{ color: "#52525b", fontSize: 13, fontWeight: "700" }}>OR</Text>
              <View style={{ flex: 1, height: 1, backgroundColor: "#27272a" }} />
            </View>
            <Text style={{ fontSize: 12, color: "#71717a", fontWeight: "700", textTransform: "uppercase", letterSpacing: 1, marginBottom: 2 }}>
              Room Code
            </Text>
            <TextInput
              value={joinCode}
              onChangeText={setJoinCode}
              placeholder="Enter a room code..."
              placeholderTextColor="#52525b"
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { marginBottom: 4 }]}
            />

            <TouchableOpacity
              onPress={handleJoin}
              activeOpacity={0.85}
              disabled={!joinCode.trim()}
            >
              <View style={[styles.button, styles.secondaryButton, { opacity: joinCode.trim() ? 1 : 0.4 }]}>
                <Text style={styles.secondaryButtonText}>⚔️ Join Duel</Text>
              </View>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>

      {/* QR Scanner Modal from old index */}
      <Modal visible={showScanner} animationType="slide" presentationStyle="fullScreen">
        <View style={styles.scannerContainer}>
          <CameraView
            style={StyleSheet.absoluteFillObject}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
            videoQuality="1080p"
            autofocus="on"
          />
          <View style={styles.scannerOverlay}>
            <View style={styles.overlayTop}>
              <Text style={styles.scannerTitle}>Scan Room QR Code</Text>
              <Text style={styles.scannerSubtitle}>Point your camera at the QR code shown on your friend's screen</Text>
            </View>
            <View style={styles.overlayMiddle}>
              <View style={styles.overlaySide} />
              <View style={styles.viewfinder}>
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
              </View>
              <View style={styles.overlaySide} />
            </View>
            <View style={styles.overlayBottom}>
              <TouchableOpacity onPress={() => setShowScanner(false)} activeOpacity={0.85} style={styles.cancelButton}>
                <Text style={styles.cancelText}>✕ Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const VIEWFINDER_SIZE = 250;

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#18181b",
    borderRadius: 24,
    padding: 24,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#27272a",
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(34, 204, 136, 0.1)",
    justifyContent: "center",
    alignItems: "center",
  },
  miniAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#27272a",
  },
  input: {
    backgroundColor: "#18181b",
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingVertical: 18,
    fontSize: 18,
    color: "#fff",
    borderWidth: 1.5,
    borderColor: "#27272a",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  button: {
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
  },
  primaryButton: {
    backgroundColor: "#22cc88",
    shadowColor: "#22cc88",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 8,
  },
  primaryButtonText: { color: "#fff", fontSize: 18 },
  outlineButton: {
    backgroundColor: "#09090b",
    borderWidth: 1.5,
    borderColor: "#22cc88",
  },
  outlineButtonText: { color: "#22cc88", fontSize: 18, fontWeight: "800" },
  secondaryButton: {
    backgroundColor: "#7c3aed",
    shadowColor: "#7c3aed",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 8,
  },
  secondaryButtonText: { color: "#fff", fontSize: 18, fontWeight: "800" },

  scannerContainer: { flex: 1, backgroundColor: "#000" },
  scannerOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center" },
  overlayTop: { flex: 1, width: "100%", backgroundColor: "rgba(0, 0, 0, 0.7)", justifyContent: "flex-end", alignItems: "center", paddingBottom: 24, paddingHorizontal: 32 },
  overlayMiddle: { flexDirection: "row", height: VIEWFINDER_SIZE },
  overlaySide: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.7)" },
  viewfinder: { width: VIEWFINDER_SIZE, height: VIEWFINDER_SIZE, position: "relative" },
  overlayBottom: { flex: 1, width: "100%", backgroundColor: "rgba(0, 0, 0, 0.7)", alignItems: "center", paddingTop: 40 },
  scannerTitle: { color: "#fff", fontSize: 22, fontWeight: "800", textAlign: "center", marginBottom: 8 },
  scannerSubtitle: { color: "#aaa", fontSize: 14, textAlign: "center", lineHeight: 20 },
  cancelButton: { backgroundColor: "rgba(255, 255, 255, 0.15)", borderRadius: 14, paddingHorizontal: 32, paddingVertical: 14 },
  cancelText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  corner: { position: "absolute", width: 28, height: 28, borderColor: "#22cc88" },
  cornerTL: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 8 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 8 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 8 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 8 },
});
