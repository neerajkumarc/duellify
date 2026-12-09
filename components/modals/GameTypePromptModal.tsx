import { View, Text, Modal, TouchableOpacity, StyleSheet } from "react-native";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton } from "../Button";

interface GameTypePromptModalProps {
  visible: boolean;
  targetUser: { name: string } | null;
  onSelectGame: (gameType: "math" | "tug" | "quiz" | "flags") => void;
  onClose: () => void;
}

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
          <Text style={{ fontSize: 48, marginBottom: spacing.sm }}>⚔️</Text>
          <Text style={[styles.userModalName, { textAlign: "center", marginBottom: spacing.xs }]}>
            CHALLENGE {targetUser.name}
          </Text>
          <Text style={{ fontFamily: "Anton_400Regular", color: colors.black + "80", fontSize: 14, textAlign: "center", marginBottom: spacing.md }}>
            SELECT A GAME FOR YOUR DUEL
          </Text>

          {/* Game cards: 2 per row */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: spacing.sm, width: "100%" }}>
            {([
              { gameType: "math", color: colors.purple, tagColor: colors.white, tag: "FAST-PACED", title: "🧮 MATH DUEL", desc: "OUTSMART RIVAL IN CALCULATION" },
              { gameType: "tug", color: colors.orange, tagColor: colors.white, tag: "RAPID FIRE", title: "🪢 TUG OF WAR", desc: "PULL THE ROPE BY SOLVING MATH FASTER" },
              { gameType: "quiz", color: colors.blue, tagColor: colors.black, tag: "AI POWERED", title: "🧠 AI TOPIC QUIZ", desc: "CHALLENGE FRIEND ON ANY CUSTOM AI TOPIC" },
              { gameType: "flags", color: colors.yellow, tagColor: colors.white, tag: "GEOGRAPHY", title: "🌍 FLAG GUESSING", desc: "GUESS THE COUNTRY FROM ITS FLAG" },
            ] as const).map((g) => (
              <TouchableOpacity
                key={g.gameType}
                onPress={() => onSelectGame(g.gameType)}
                activeOpacity={0.8}
                style={[styles.gameSelectCard, { borderColor: g.color, width: "48%", marginTop: 0, marginBottom: 0, minHeight: 104 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.gameSelectTag, { backgroundColor: g.color, color: g.tagColor }]}>{g.tag}</Text>
                  <Text style={[styles.gameSelectTitle, { fontSize: 16 }]}>{g.title}</Text>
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
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  userModalContainer: {
    flex: 1,
    backgroundColor: "rgba(10, 10, 10, 0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
  },
  userModalCard: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    width: "100%",
    maxWidth: 340,
    alignItems: "center",
    shadowColor: colors.black,
    shadowOffset: { width: 6, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  userModalName: {
    fontFamily: "Anton_400Regular",
    fontSize: 24,
    color: colors.black,
    textTransform: "uppercase",
  },
  gameSelectCard: {
    width: "100%",
    backgroundColor: colors.offwhite,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.xs,
  },
  gameSelectTag: {
    fontFamily: "Anton_400Regular",
    fontSize: 10,
    color: colors.white,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: layout.borderRadius.pill,
    alignSelf: "flex-start",
    marginBottom: 4,
    textTransform: "uppercase",
  },
  gameSelectTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 20,
    color: colors.black,
    marginBottom: 2,
  },
  gameSelectDesc: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    color: colors.black + "80",
  },
});
