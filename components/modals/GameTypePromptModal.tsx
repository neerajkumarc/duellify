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
            {/* Math Duel Button Card */}
            <TouchableOpacity
              onPress={() => onSelectGame("math")}
              activeOpacity={0.8}
              style={[styles.gameSelectCard, { borderColor: colors.purple, width: "48%", marginTop: 0, marginBottom: 0, minHeight: 104 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.gameSelectTag, { backgroundColor: colors.purple }]}>FAST-PACED</Text>
                <Text style={[styles.gameSelectTitle, { fontSize: 16 }]}>🧮 MATH DUEL</Text>
                <Text style={styles.gameSelectDesc}>OUTSMART RIVAL IN CALCULATION</Text>
              </View>
            </TouchableOpacity>

            {/* Tug of War Button Card */}
            <TouchableOpacity
              onPress={() => onSelectGame("tug")}
              activeOpacity={0.8}
              style={[styles.gameSelectCard, { borderColor: colors.orange, width: "48%", marginTop: 0, marginBottom: 0, minHeight: 104 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.gameSelectTag, { backgroundColor: colors.orange }]}>RAPID FIRE</Text>
                <Text style={[styles.gameSelectTitle, { fontSize: 16 }]}>🪢 TUG OF WAR</Text>
                <Text style={styles.gameSelectDesc}>PULL THE ROPE BY SOLVING MATH FASTER</Text>
              </View>
            </TouchableOpacity>

            {/* AI Quiz Button Card */}
            <TouchableOpacity
              onPress={() => onSelectGame("quiz")}
              activeOpacity={0.8}
              style={[styles.gameSelectCard, { borderColor: colors.blue, width: "48%", marginTop: 0, marginBottom: 0, minHeight: 104 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.gameSelectTag, { backgroundColor: colors.blue, color: colors.black }]}>AI POWERED</Text>
                <Text style={[styles.gameSelectTitle, { fontSize: 16 }]}>🧠 AI TOPIC QUIZ</Text>
                <Text style={styles.gameSelectDesc}>CHALLENGE FRIEND ON ANY CUSTOM AI TOPIC</Text>
              </View>
            </TouchableOpacity>

            {/* Flag Guessing Button Card */}
            <TouchableOpacity
              onPress={() => onSelectGame("flags")}
              activeOpacity={0.8}
              style={[styles.gameSelectCard, { borderColor: colors.yellow, width: "48%", marginTop: 0, marginBottom: 0, minHeight: 104 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.gameSelectTag, { backgroundColor: colors.yellow }]}>GEOGRAPHY</Text>
                <Text style={[styles.gameSelectTitle, { fontSize: 16 }]}>🌍 FLAG GUESSING</Text>
                <Text style={styles.gameSelectDesc}>GUESS THE COUNTRY FROM ITS FLAG</Text>
              </View>
            </TouchableOpacity>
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
