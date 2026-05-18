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
      <View style={{ flex: 1, backgroundColor: "#0f172a", justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator size="large" color="#a3e635" />
      </View>
    );
  }

  if (screenState === "onboarding") {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, backgroundColor: "#0f172a" }}>
        <View style={{ flex: 1, paddingHorizontal: 24, justifyContent: "center" }}>
          <Animated.View entering={FadeInDown.delay(100).springify()} style={{ marginBottom: 40, alignItems: "center" }}>
            <View style={[styles.iconBox, { width: 80, height: 80, borderRadius: 40, marginBottom: 20, backgroundColor: "#3b82f6", shadowColor: "#3b82f6", shadowOpacity: 0.5, shadowRadius: 20 }]}>
              <Ionicons name="game-controller" size={40} color="#fff" />
            </View>
            <Text style={{ fontSize: 44, fontWeight: "900", color: "#f8fafc", letterSpacing: -1, marginBottom: 8, textAlign: "center" }}>
              Welcome to <Text style={{ color: "#a3e635" }}>Duellify</Text>
            </Text>
            <Text style={{ fontSize: 18, color: "#94a3b8", fontWeight: "600" }}>
              What should we call you?
            </Text>
          </Animated.View>

          <Animated.View entering={FadeInUp.delay(200).springify()}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Enter your name..."
              placeholderTextColor="#64748b"
              maxLength={16}
              style={[styles.input, { marginBottom: 24 }]}
            />
            <TouchableOpacity onPress={handleSaveName} activeOpacity={0.7} disabled={!name.trim()} >
              <View style={[styles.button, styles.primaryButton, { opacity: name.trim() ? 1 : 0.5 }]}>
                <Text style={styles.primaryButtonText}>Continue 🚀</Text>
              </View>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    );
  }

  if (screenState === "choose") {
    return (
      <View style={{ flex: 1, backgroundColor: "#0f172a", paddingHorizontal: 24, paddingTop: 64 }}>
        {/* Profile Header */}
        <Animated.View entering={FadeInDown.delay(50).springify()} style={{ flexDirection: "row", alignItems: "center", marginBottom: 32 }}>
          <TouchableOpacity onPress={() => setScreenState("onboarding")} activeOpacity={0.7} style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "#a3e635", justifyContent: "center", alignItems: "center", position: "relative", borderWidth: 3, borderColor: "#0f172a" }}>
              <Ionicons name="person" size={24} color="#0f172a" />
              {/* Online Indicator */}
              <View style={{ position: "absolute", bottom: 0, right: 0, width: 14, height: 14, borderRadius: 7, backgroundColor: "#3b82f6", borderWidth: 2, borderColor: "#0f172a" }} />
            </View>
            <View style={{ marginLeft: 12 }}>
              <Text style={{ color: "#94a3b8", fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1.5 }}>Welcome Back,</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ color: "#f8fafc", fontSize: 18, fontWeight: "900" }}>{name}</Text>
                <Ionicons name="pencil" size={14} color="#64748b" style={{ marginTop: 2 }} />
              </View>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Title */}
        <Animated.View entering={FadeInDown.delay(100).springify()} style={{ marginBottom: 32 }}>
          <Text style={{ fontSize: 40, fontWeight: "900", color: "#f8fafc", letterSpacing: -1 }}>
            Choose Your
          </Text>
          <Text style={{ fontSize: 40, fontWeight: "900", color: "#a3e635", letterSpacing: -0.5, marginTop: -4 }}>
            Duel ⚔️
          </Text>
        </Animated.View>

        {/* Math Duel Card */}
        <Animated.View entering={FadeInDown.delay(150).springify()}>
          <TouchableOpacity onPress={() => setScreenState("join")} activeOpacity={0.8} style={[styles.card, { borderColor: "#3b82f6", borderBottomColor: "#1d4ed8" }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: "#60a5fa", fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1.5, marginBottom: 4 }}>Fast-Paced</Text>
                <Text style={{ color: "#f8fafc", fontSize: 26, fontWeight: "900", marginBottom: 4 }}>Math Duel</Text>
                <Text style={{ color: "#94a3b8", fontSize: 14, fontWeight: "600", lineHeight: 20 }}>Outsmart rivals in calculation</Text>
              </View>
              <View style={[styles.iconBox, { backgroundColor: "#3b82f6", shadowColor: "#3b82f6", shadowOpacity: 0.4, shadowRadius: 10 }]}>
                <Ionicons name="calculator" size={24} color="#fff" />
              </View>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Flag Guessing Card */}
        <Animated.View entering={FadeInDown.delay(200).springify()}>
          <View style={[styles.card, { opacity: 0.6, borderColor: "#ec4899", borderBottomColor: "#be185d" }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: "#f472b6", fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1.5, marginBottom: 4 }}>Coming Soon</Text>
                <Text style={{ color: "#f8fafc", fontSize: 26, fontWeight: "900", marginBottom: 4 }}>Flag Guessing</Text>
                <Text style={{ color: "#94a3b8", fontSize: 14, fontWeight: "600", lineHeight: 20 }}>Identify flags from around the world</Text>
              </View>
              <View style={[styles.iconBox, { backgroundColor: "#ec4899" }]}>
                <Ionicons name="earth" size={24} color="#fff" />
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
      style={{ flex: 1, backgroundColor: "#0f172a" }}
    >
      <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 64 }}>
        <TouchableOpacity onPress={() => setScreenState("choose")} style={{ alignSelf: "flex-start", padding: 8, marginBottom: 24, zIndex: 10, marginLeft: -8, backgroundColor: "#1e293b", borderRadius: 20 }}>
          <Ionicons name="arrow-back" size={24} color="#f8fafc" />
        </TouchableOpacity>

        <Animated.View entering={FadeIn.springify()} style={{ marginBottom: 32 }}>
          <Text style={{ fontSize: 36, fontWeight: "900", color: "#f8fafc" }}>
            Play with a friend
          </Text>
        </Animated.View>

        <Animated.View entering={FadeIn.springify()}>
          {/* Create Room Section */}
          <View style={[styles.sectionContainer, { borderColor: "#a3e635", borderBottomWidth: 6, borderBottomColor: "#65a30d" }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <Text style={{ color: "#f8fafc", fontSize: 22, fontWeight: "900" }}>Host a duel</Text>
            </View>
            <TouchableOpacity onPress={handleCreate} activeOpacity={0.7}>
              <View style={[styles.button, styles.primaryButton]}>
                <Text style={styles.primaryButtonText}>🎮 Create Room</Text>
              </View>
            </TouchableOpacity>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 16, marginVertical: 20 }}>
            <View style={{ flex: 1, height: 2, backgroundColor: "#334155", borderRadius: 1 }} />
            <Text style={{ color: "#64748b", fontSize: 14, fontWeight: "900", letterSpacing: 1 }}>OR</Text>
            <View style={{ flex: 1, height: 2, backgroundColor: "#334155", borderRadius: 1 }} />
          </View>

          {/* Join Room Section */}
          <View style={[styles.sectionContainer, { borderColor: "#3b82f6", borderBottomWidth: 6, borderBottomColor: "#1d4ed8" }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <Text style={{ color: "#f8fafc", fontSize: 22, fontWeight: "900" }}>Join a duel</Text>
            </View>
            <TouchableOpacity onPress={handleOpenScanner} activeOpacity={0.7}>
              <View style={[styles.button, styles.outlineButton]}>
                <Ionicons name="qr-code" size={20} color="#a3e635" style={{ marginRight: 8 }} />
                <Text style={styles.outlineButtonText}>Scan QR Code</Text>
              </View>
            </TouchableOpacity>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 16 }}>
              <View style={{ flex: 1, height: 2, backgroundColor: "#334155", borderRadius: 1 }} />
              <Text style={{ color: "#64748b", fontSize: 12, fontWeight: "900", letterSpacing: 1 }}>OR</Text>
              <View style={{ flex: 1, height: 2, backgroundColor: "#334155", borderRadius: 1 }} />
            </View>

            <Text style={{ fontSize: 12, color: "#94a3b8", fontWeight: "900", textTransform: "uppercase", letterSpacing: 1.5, marginBottom: 6, marginLeft: 4 }}>
              Room Code
            </Text>
            <TextInput
              value={joinCode}
              onChangeText={setJoinCode}
              placeholder="Enter 8-digit code"
              placeholderTextColor="#64748b"
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { marginBottom: 16, backgroundColor: "#0f172a" }]}
            />

            <TouchableOpacity
              onPress={handleJoin}
              activeOpacity={0.7}
              disabled={!joinCode.trim()}
            >
              <View style={[styles.button, styles.secondaryButton, { opacity: joinCode.trim() ? 1 : 0.5 }]}>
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
              <Text style={styles.scannerTitle}>Scan Room Code</Text>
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
              <TouchableOpacity onPress={() => setShowScanner(false)} activeOpacity={0.7} style={styles.cancelButton}>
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
    backgroundColor: "#1e293b",
    borderRadius: 24,
    padding: 24,
    marginBottom: 20,
    borderWidth: 2,
    borderColor: "#334155",
    borderBottomWidth: 8,
  },
  sectionContainer: {
    backgroundColor: "#1e293b",
    borderRadius: 28,
    padding: 20,
    borderWidth: 2,
    borderColor: "#334155",
  },
  iconBox: {
    width: 56,
    height: 56,
    borderRadius: 20,
    backgroundColor: "rgba(163, 230, 53, 0.2)",
    justifyContent: "center",
    alignItems: "center",
  },
  input: {
    backgroundColor: "#1e293b",
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 20,
    fontSize: 20,
    fontWeight: "800",
    color: "#f8fafc",
    borderWidth: 2,
    borderColor: "#334155",
    borderBottomWidth: 4,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  button: {
    borderRadius: 20,
    paddingVertical: 18,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
  },
  primaryButton: {
    backgroundColor: "#a3e635",
    borderWidth: 2,
    borderColor: "#a3e635",
    borderBottomWidth: 6,
    borderBottomColor: "#65a30d",
  },
  primaryButtonText: { color: "#0f172a", fontSize: 20, fontWeight: "900" },
  outlineButton: {
    backgroundColor: "#0f172a",
    borderWidth: 2,
    borderColor: "#334155",
    borderBottomWidth: 6,
    borderBottomColor: "#1e293b",
  },
  outlineButtonText: { color: "#f8fafc", fontSize: 20, fontWeight: "900" },
  secondaryButton: {
    backgroundColor: "#ec4899",
    borderWidth: 2,
    borderColor: "#ec4899",
    borderBottomWidth: 6,
    borderBottomColor: "#be185d",
  },
  secondaryButtonText: { color: "#fff", fontSize: 20, fontWeight: "900" },

  scannerContainer: { flex: 1, backgroundColor: "#0f172a" },
  scannerOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center" },
  overlayTop: { flex: 1, width: "100%", backgroundColor: "rgba(15, 23, 42, 0.8)", justifyContent: "flex-end", alignItems: "center", paddingBottom: 24, paddingHorizontal: 32 },
  overlayMiddle: { flexDirection: "row", height: VIEWFINDER_SIZE },
  overlaySide: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.8)" },
  viewfinder: { width: VIEWFINDER_SIZE, height: VIEWFINDER_SIZE, position: "relative" },
  overlayBottom: { flex: 1, width: "100%", backgroundColor: "rgba(15, 23, 42, 0.8)", alignItems: "center", paddingTop: 40 },
  scannerTitle: { color: "#f8fafc", fontSize: 28, fontWeight: "900", textAlign: "center", marginBottom: 8 },
  scannerSubtitle: { color: "#94a3b8", fontSize: 16, fontWeight: "600", textAlign: "center", lineHeight: 24 },
  cancelButton: { backgroundColor: "#ef4444", borderRadius: 20, paddingHorizontal: 32, paddingVertical: 16, borderWidth: 2, borderColor: "#ef4444", borderBottomWidth: 6, borderBottomColor: "#b91c1c" },
  cancelText: { color: "#fff", fontSize: 18, fontWeight: "900" },
  corner: { position: "absolute", width: 32, height: 32, borderColor: "#a3e635" },
  cornerTL: { top: 0, left: 0, borderTopWidth: 6, borderLeftWidth: 6, borderTopLeftRadius: 16 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 6, borderRightWidth: 6, borderTopRightRadius: 16 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 6, borderLeftWidth: 6, borderBottomLeftRadius: 16 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 6, borderRightWidth: 6, borderBottomRightRadius: 16 },
});
