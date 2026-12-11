import { View, Text, Modal, TouchableOpacity, ScrollView, StyleSheet } from "react-native";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { CTAButton } from "../ui/Button";
import type { GameType } from "../../shared/protocol";

interface GameTypePromptModalProps {
  visible: boolean;
  targetUser: { name: string } | null;
  onSelectGame: (gameType: GameType) => void;
  onClose: () => void;
}

const GAMES = [
  { gameType: "math", color: colors.green, tagColor: colors.black, tag: "FAST-PACED", emoji: "🧮", title: "MATH DUEL", desc: "Outsmart your rival in calculations" },
  { gameType: "tug", color: colors.orange, tagColor: colors.white, tag: "RAPID FIRE", emoji: "🪢", title: "TUG OF WAR", desc: "Solve fast, pull harder" },
  { gameType: "quiz", color: colors.blue, tagColor: colors.black, tag: "AI POWERED", emoji: "🧠", title: "AI QUIZ", desc: "Any topic, AI-generated questions" },
  { gameType: "flags", color: colors.yellow, tagColor: colors.black, tag: "GEOGRAPHY", emoji: "🌍", title: "FLAG GUESSING", desc: "Guess the country from its flag" },
  { gameType: "ttt", color: colors.purple, tagColor: colors.white, tag: "STRATEGY", emoji: "❌⭕", title: "TIC TAC TOE", desc: "Three in a row wins the round" },
  { gameType: "sudoku", color: colors.green, tagColor: colors.black, tag: "PUZZLE", emoji: "🔢", title: "SUDOKU", desc: "Fill every row, column and box" },
  // Custom Topic is the quiz flow with a host-entered topic (set in the
  // lobby), same as the home-screen tile — so it sends gameType "quiz".
  { gameType: "quiz", color: colors.purple, tagColor: colors.black, tag: "CUSTOM", emoji: "🎯", title: "CUSTOM TOPIC", desc: "Create your own trivia duel" },
] as const;

export function GameTypePromptModal({ visible, targetUser, onSelectGame, onClose }: GameTypePromptModalProps) {
  if (!visible || !targetUser) return null;

  return (
    <Modal
      visible={true}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.userModalContainer}>
        <View style={styles.userModalCard}>
          <View style={styles.iconBadge}>
            <Text style={{ fontSize: 34 }}>⚔️</Text>
          </View>
          <Text
            style={styles.userModalName}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.65}
          >
            CHALLENGE {targetUser.name.toUpperCase()}
          </Text>
          <Text style={styles.userModalSub}>SELECT A GAME FOR YOUR DUEL</Text>

          <ScrollView
            style={{ width: "100%", flexShrink: 1 }}
            contentContainerStyle={{ paddingBottom: spacing.xs }}
            showsVerticalScrollIndicator={false}
          >
            {/* Game tiles: 2 per row */}
            <View style={styles.gameGrid}>
              {GAMES.map((g) => (
                <TouchableOpacity
                  key={g.gameType + g.title}
                  onPress={() => onSelectGame(g.gameType)}
                  activeOpacity={0.85}
                  style={[styles.gameSelectCard, { shadowColor: g.color }]}
                >
                  <View style={[styles.tileBubbleTL, { backgroundColor: g.color + "45" }]} />
                  <View style={[styles.tileBubbleBR, { backgroundColor: g.color + "22" }]} />
                  <Text
                    style={[
                      styles.tileEmoji,
                      g.gameType === "ttt" ? { fontSize: 32 } : null,
                    ]}
                  >
                    {g.emoji}
                  </Text>
                  <View style={styles.tileText}>
                    <Text style={[styles.gameSelectTag, { backgroundColor: g.color, color: g.tagColor }]}>
                      {g.tag}
                    </Text>
                    <Text style={styles.gameSelectTitle} numberOfLines={2}>
                      {g.title}
                    </Text>
                    <Text style={styles.gameSelectDesc}>{g.desc}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>

            {/* Cancel button */}
            <View style={{ width: "100%", marginTop: spacing.md }}>
              <CTAButton
                label="CANCEL"
                color="black"
                variant="outline"
                onPress={onClose}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  userModalContainer: {
    flex: 1,
    backgroundColor: overlay(0.7),
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.md,
  },
  userModalCard: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    width: "100%",
    maxWidth: 560,
    maxHeight: "94%",
    alignItems: "center",
    shadowColor: colors.black,
    shadowOffset: { width: 6, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  iconBadge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.yellow,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.md,
    shadowColor: colors.black,
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  userModalName: {
    fontFamily: "Anton_400Regular",
    fontSize: 26,
    color: colors.black,
    textAlign: "center",
    marginBottom: spacing.xs,
  },
  userModalSub: {
    fontFamily: "Anton_400Regular",
    color: colors.black + "70",
    fontSize: 13,
    letterSpacing: 2,
    textAlign: "center",
    marginBottom: spacing.lg,
  },
  gameGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: spacing.md,
    width: "100%",
  },
  gameSelectCard: {
    width: "48%",
    height: 148,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    flexDirection: "row",
    overflow: "hidden",
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  tileBubbleTL: {
    position: "absolute",
    width: 132,
    height: 132,
    borderRadius: 66,
    left: -36,
    top: -28,
  },
  tileBubbleBR: {
    position: "absolute",
    width: 104,
    height: 104,
    borderRadius: 52,
    right: -38,
    bottom: -38,
  },
  tileEmoji: {
    position: "absolute",
    left: 2,
    bottom: 8,
    fontSize: 64,
    transform: [{ rotate: "-6deg" }],
  },
  tileText: {
    flex: 1,
    marginLeft: "44%",
    justifyContent: "center",
    paddingVertical: spacing.sm,
    paddingRight: spacing.xs,
  },
  gameSelectTag: {
    fontFamily: "Anton_400Regular",
    fontSize: 9,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: layout.borderRadius.pill,
    overflow: "hidden",
    alignSelf: "flex-start",
    marginBottom: 6,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  gameSelectTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 19,
    lineHeight: 22,
    color: colors.black,
    marginBottom: 3,
  },
  gameSelectDesc: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    lineHeight: 14,
    color: colors.black + "70",
  },
});
