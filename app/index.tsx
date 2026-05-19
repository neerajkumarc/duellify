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
import { colors, layout, spacing } from "../constants/theme";
import { CTAButton } from "../components/Button";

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
      <View style={{ flex: 1, backgroundColor: colors.bgBlack, justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator size="large" color={colors.green} />
      </View>
    );
  }

  if (screenState === "onboarding") {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, backgroundColor: colors.bgBlack }}>
        <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, justifyContent: "center" }}>
          
          <Animated.View entering={FadeInDown.delay(100).springify()} style={{ marginBottom: spacing.xxl, alignItems: "center" }}>
            <Text style={{ fontSize: 72, marginBottom: spacing.md }}>🎮</Text>
            <Text style={[styles.title, { color: colors.white }]}>
              WELCOME TO
            </Text>
            <Text style={[styles.title, { color: colors.green, fontSize: 80, lineHeight: 80 }]}>
              DUELLIFY
            </Text>
          </Animated.View>

          <Animated.View entering={FadeInUp.delay(200).springify()}>
            <Text style={styles.label}>WHAT'S YOUR NAME?</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="ENTER NAME"
              placeholderTextColor={colors.white + "80"}
              maxLength={16}
              style={[styles.input, { marginBottom: spacing.lg }]}
            />
            <CTAButton 
              label="CONTINUE 🚀" 
              color="green" 
              disabled={!name.trim()} 
              onPress={handleSaveName} 
            />
          </Animated.View>

          {/* Floating Stickers */}
          <Text style={[styles.sticker, { top: '15%', left: 10, transform: [{ rotate: '-15deg' }] }]}>💥</Text>
          <Text style={[styles.sticker, { top: '20%', right: 10, transform: [{ rotate: '20deg' }] }]}>🔥</Text>

        </View>
      </KeyboardAvoidingView>
    );
  }

  if (screenState === "choose") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bgBlack, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
        {/* Profile Header */}
        <Animated.View entering={FadeInDown.delay(50).springify()} style={{ flexDirection: "row", alignItems: "center", marginBottom: spacing.md }}>
          <TouchableOpacity onPress={() => setScreenState("onboarding")} activeOpacity={0.7} style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
            </View>
            <View style={{ marginLeft: spacing.md }}>
              <Text style={{ color: colors.white, fontFamily: 'Anton_400Regular', fontSize: 16 }}>{name}</Text>
              <Text style={{ color: colors.green, fontFamily: 'Anton_400Regular', fontSize: 14 }}>EDIT PROFILE</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Title */}
        <Animated.View entering={FadeInDown.delay(100).springify()} style={{ marginBottom: spacing.md }}>
          <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
            CHOOSE YOUR
          </Text>
          <Text style={[styles.title, { color: colors.green, fontSize: 48, lineHeight: 48 }]}>
            DUEL ⚔️
          </Text>
        </Animated.View>

        {/* Math Duel Card */}
        <Animated.View entering={FadeInDown.delay(150).springify()}>
          <TouchableOpacity onPress={() => setScreenState("join")} activeOpacity={1} style={[styles.card, { backgroundColor: colors.white }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTag}>FAST-PACED</Text>
                <Text style={styles.cardTitle}>MATH DUEL</Text>
                <Text style={styles.cardSubtitle}>OUTSMART RIVALS IN CALCULATION</Text>
              </View>
              <Text style={{ fontSize: 48 }}>🧮</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Flag Guessing Card */}
        <Animated.View entering={FadeInDown.delay(200).springify()}>
          <View style={[styles.card, { backgroundColor: colors.offwhite, opacity: 0.8 }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTag, { backgroundColor: colors.purple }]}>COMING SOON</Text>
                <Text style={styles.cardTitle}>FLAG GUESSING</Text>
                <Text style={styles.cardSubtitle}>IDENTIFY FLAGS FROM AROUND THE WORLD</Text>
              </View>
              <Text style={{ fontSize: 48 }}>🌍</Text>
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
      style={{ flex: 1, backgroundColor: colors.bgBlack }}
    >
      <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
        <TouchableOpacity onPress={() => setScreenState("choose")} style={[styles.backButton, { marginBottom: spacing.xs }]}>
          <Text style={styles.backButtonText}>← BACK</Text>
        </TouchableOpacity>

        <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.xs }}>
          <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
            PLAY WITH
          </Text>
          <Text style={[styles.title, { color: colors.purple, fontSize: 48, lineHeight: 48 }]}>
            A FRIEND
          </Text>
        </Animated.View>

        <Animated.View 
          entering={FadeIn.springify()} 
          style={{ gap: spacing.sm, paddingBottom: spacing.lg }}
        >
          {/* Host Card */}
          <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md, marginBottom: 0 }]}>
            <Text style={styles.cardTag}>MULTIPLAYER</Text>
            <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>HOST A DUEL</Text>
            <CTAButton label="🎮 CREATE ROOM" color="green" onPress={handleCreate} />
          </View>

          {/* Join Card */}
          <View style={[styles.card, { backgroundColor: colors.offwhite, padding: spacing.md, marginBottom: 0 }]}>
            <Text style={[styles.cardTag, { backgroundColor: colors.purple }]}>CONNECT</Text>
            <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>JOIN A DUEL</Text>
            
            <View style={{ gap: spacing.xs }}>
              <CTAButton label="📸 SCAN QR CODE" color="purple" onPress={handleOpenScanner} />

              <TextInput
                value={joinCode}
                onChangeText={setJoinCode}
                placeholder="ENTER 8-DIGIT ROOM CODE"
                placeholderTextColor={colors.black + "60"}
                autoCapitalize="characters"
                autoCorrect={false}
                style={[styles.input, { 
                  marginVertical: spacing.xs, 
                  backgroundColor: colors.white, 
                  color: colors.black, 
                  borderColor: colors.black,
                  fontSize: 20,
                  paddingVertical: spacing.md,
                  textAlign: 'center'
                }]}
              />

              <CTAButton label="⚔️ JOIN DUEL" color="green" onPress={handleJoin} disabled={!joinCode.trim()} />
            </View>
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
            autofocus="on"
          />
          <View style={styles.scannerOverlay}>
            <View style={styles.overlayTop}>
              <Text style={styles.scannerTitle}>SCAN ROOM CODE</Text>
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
              <CTAButton label="CANCEL" color="white" variant="filled" onPress={() => setShowScanner(false)} />
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const VIEWFINDER_SIZE = 250;

const styles = StyleSheet.create({
  title: {
    fontFamily: 'Anton_400Regular',
    fontSize: 64,
    lineHeight: 64,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  label: {
    fontFamily: 'Anton_400Regular',
    fontSize: 20,
    color: colors.white,
    marginBottom: spacing.sm,
    textTransform: 'uppercase',
  },
  input: {
    backgroundColor: colors.black,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.white,
    borderRadius: layout.borderRadius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    fontSize: 24,
    fontFamily: 'Anton_400Regular',
    color: colors.white,
    textTransform: 'uppercase',
  },
  sticker: {
    position: 'absolute',
    fontSize: 48,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.green,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontFamily: 'Anton_400Regular',
    fontSize: 32,
    color: colors.black,
  },
  card: {
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    marginBottom: spacing.lg,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
  },
  cardTag: {
    backgroundColor: colors.green,
    fontFamily: 'Anton_400Regular',
    fontSize: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: layout.borderRadius.pill,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    alignSelf: 'flex-start',
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  cardTitle: {
    fontFamily: 'Anton_400Regular',
    fontSize: 36,
    color: colors.black,
    marginBottom: spacing.xs,
  },
  cardSubtitle: {
    fontFamily: 'Anton_400Regular',
    fontSize: 16,
    color: colors.black,
  },
  backButton: {
    marginBottom: spacing.lg,
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
  },
  backButtonText: {
    fontFamily: 'Anton_400Regular',
    fontSize: 16,
    color: colors.black,
  },
  sectionContainer: {
    borderRadius: layout.borderRadius.xl,
    padding: spacing.md,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
  },
  sectionTitle: {
    fontFamily: 'Anton_400Regular',
    fontSize: 24,
    color: colors.black,
    marginBottom: spacing.sm,
  },
  
  // Scanner styles
  scannerContainer: { flex: 1, backgroundColor: colors.black },
  scannerOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center" },
  overlayTop: { flex: 1, width: "100%", backgroundColor: "rgba(10, 10, 10, 0.8)", justifyContent: "flex-end", alignItems: "center", paddingBottom: spacing.xl, paddingHorizontal: spacing.xl },
  overlayMiddle: { flexDirection: "row", height: VIEWFINDER_SIZE },
  overlaySide: { flex: 1, backgroundColor: "rgba(10, 10, 10, 0.8)" },
  viewfinder: { width: VIEWFINDER_SIZE, height: VIEWFINDER_SIZE, position: "relative" },
  overlayBottom: { flex: 1, width: "100%", backgroundColor: "rgba(10, 10, 10, 0.8)", alignItems: "center", paddingTop: spacing.xl },
  scannerTitle: { fontFamily: 'Anton_400Regular', color: colors.white, fontSize: 32, textAlign: "center" },
  corner: { position: "absolute", width: 32, height: 32, borderColor: colors.green },
  cornerTL: { top: 0, left: 0, borderTopWidth: 6, borderLeftWidth: 6, borderTopLeftRadius: 16 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 6, borderRightWidth: 6, borderTopRightRadius: 16 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 6, borderLeftWidth: 6, borderBottomLeftRadius: 16 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 6, borderRightWidth: 6, borderBottomRightRadius: 16 },
});
