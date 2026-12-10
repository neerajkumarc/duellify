import { View, Text, ScrollView, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, StyleSheet } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton } from "../Button";

interface DuelOptionsScreenProps {
  visible: boolean;
  selectedGame: "math" | "tug" | "quiz" | "flags" | "ttt" | "pong";
  pendingCount: number;
  joinCode: string;
  setJoinCode: (code: string) => void;
  handleQuickMatch: () => void;
  handleCreateRoom: () => void;
  handleJoinRoom: () => void;
  handleOpenScanner: () => void;
  setScreenState: any;
  setCameFromGameSelection: (val: boolean) => void;
}

export function DuelOptionsScreen({
  visible,
  selectedGame,
  pendingCount,
  joinCode,
  setJoinCode,
  handleQuickMatch,
  handleCreateRoom,
  handleJoinRoom,
  handleOpenScanner,
  setScreenState,
  setCameFromGameSelection,
}: DuelOptionsScreenProps) {
  if (!visible) return null;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={{ flex: 1 }}
    >
      <ScrollView style={{ flex: 1, backgroundColor: colors.bgBlack }} contentContainerStyle={{ paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl, paddingBottom: spacing.xl }}>
        <TouchableOpacity
          onPress={() => {
            setCameFromGameSelection(false);
            setScreenState("choose");
          }}
          style={[styles.backButton, { marginBottom: spacing.md }]}
        >
          <Text style={styles.backButtonText}>← BACK</Text>
        </TouchableOpacity>

        <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.md }}>
          <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
            {selectedGame === "tug" ? "PLAY TUG" : selectedGame === "quiz" ? "PLAY AI" : selectedGame === "flags" ? "PLAY FLAGS" : selectedGame === "ttt" ? "PLAY TIC TAC" : selectedGame === "pong" ? "PLAY PONG" : "PLAY MATH"}
          </Text>
          <Text style={[styles.title, { color: selectedGame === "tug" ? colors.orange : selectedGame === "quiz" ? colors.blue : selectedGame === "flags" ? colors.yellow : selectedGame === "ttt" ? colors.green : selectedGame === "pong" ? colors.orange : colors.purple, fontSize: 48, lineHeight: 48 }]}>
            {selectedGame === "tug" ? "OF WAR 🪢" : selectedGame === "quiz" ? "TOPIC QUIZ 🧠" : selectedGame === "flags" ? "GUESSING 🌍" : selectedGame === "ttt" ? "TOE ❌⭕" : selectedGame === "pong" ? "AIR HOCKEY 🏓" : "DUEL ⚔️"}
          </Text>
        </Animated.View>

        <Animated.View entering={FadeIn.springify()} style={{ gap: spacing.md }}>
          {/* Quick Match Card - Disabled for Custom Topic / Quiz / Flags */}
          {selectedGame !== "quiz" && selectedGame !== "flags" && selectedGame !== "ttt" && selectedGame !== "pong" && (
            <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md }]}>
              <Text style={styles.cardTag}>AUTOMATED</Text>
              <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>⚡ QUICK MATCH</Text>
              <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14, marginBottom: spacing.md }}>
                MATCH RANDOMLY WITH ANY ONLINE PLAYER INSTANTLY!
              </Text>
              <CTAButton label="⚡ FIND MATCH" color="green" onPress={handleQuickMatch} />
            </View>
          )}

          {/* Friends Duel Card */}
          <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md }]}>
            <Text style={[styles.cardTag, { backgroundColor: colors.purple }]}>SOCIAL</Text>
            <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>👥 DUEL FRIEND</Text>
            <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14, marginBottom: spacing.md }}>
              CHALLENGE YOUR FRIENDS OR ACTIVE ONLINE PLAYERS!
            </Text>
            <View style={{ position: "relative", alignSelf: "stretch" }}>
              <CTAButton
                label="👥 CHALLENGE FRIEND"
                color="green"
                onPress={() => {
                  setCameFromGameSelection(true);
                  setScreenState("friends-list");
                }}
              />
              {pendingCount > 0 && (
                <View style={styles.friendsCardBadge}>
                  <Text style={styles.friendsBadgeText}>{pendingCount}</Text>
                </View>
              )}
            </View>
          </View>

          {/* Custom Room Card */}
          <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md }]}>
            <Text style={styles.cardTag}>MULTIPLAYER</Text>
            <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>🔑 CUSTOM ROOM</Text>

            <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
              <CTAButton label="🎮 CREATE ROOM CODE" color="green" onPress={handleCreateRoom} />

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>OR</Text>
                <View style={styles.dividerLine} />
              </View>

              <CTAButton label="📸 SCAN QR CODE" color="purple" onPress={handleOpenScanner} />

              <TextInput
                value={joinCode}
                onChangeText={setJoinCode}
                placeholder="ENTER 8-DIGIT ROOM CODE"
                placeholderTextColor={colors.black + "60"}
                autoCapitalize="characters"
                autoCorrect={false}
                style={styles.joinInput}
              />

              <CTAButton
                label="⚔️ JOIN DUEL"
                color="green"
                onPress={handleJoinRoom}
                disabled={!joinCode.trim()}
              />
            </View>
          </View>
        </Animated.View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  backButton: {
    alignSelf: "flex-start",
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
  },
  backButtonText: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black,
  },
  title: {
    fontFamily: "Anton_400Regular",
    fontSize: 64,
    lineHeight: 64,
    textAlign: "center",
    textTransform: "uppercase",
  },
  card: {
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    marginBottom: spacing.lg,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    shadowColor: colors.black,
    shadowOffset: { width: 5, height: 5 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  cardTag: {
    backgroundColor: colors.green,
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: layout.borderRadius.pill,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    alignSelf: "flex-start",
    marginBottom: spacing.sm,
    overflow: "hidden",
  },
  cardTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 36,
    color: colors.black,
    marginBottom: spacing.xs,
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: spacing.sm,
  },
  dividerLine: {
    flex: 1,
    height: 2,
    backgroundColor: colors.black + "20",
  },
  dividerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black + "50",
    marginHorizontal: spacing.sm,
  },
  joinInput: {
    backgroundColor: colors.white,
    color: colors.black,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    fontSize: 20,
    fontFamily: "Anton_400Regular",
    paddingVertical: spacing.md,
    textAlign: "center",
    marginVertical: spacing.xs,
    textTransform: "uppercase",
  },
  friendsCardBadge: {
    position: "absolute",
    top: -6,
    right: -6,
    backgroundColor: colors.wrong,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 5,
    borderWidth: 1.5,
    borderColor: colors.black,
    zIndex: 10,
  },
  friendsBadgeText: {
    color: colors.white,
    fontFamily: "Anton_400Regular",
    fontSize: 9,
  },
});
