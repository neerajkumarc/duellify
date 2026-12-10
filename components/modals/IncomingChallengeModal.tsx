import { View, Text, Modal, StyleSheet } from "react-native";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { CTAButton } from "../ui/Button";

interface IncomingChallengeModalProps {
  visible: boolean;
  challengerName: string;
  gameType?: string;
  onAccept: () => void;
  onDecline: () => void;
}

export function IncomingChallengeModal({ visible, challengerName, gameType, onAccept, onDecline }: IncomingChallengeModalProps) {
  if (!visible) return null;

  return (
    <Modal visible={true} transparent={true} animationType="slide" onRequestClose={onDecline}>
      <View style={styles.challengeModalContainer}>
        <View style={styles.challengeCard}>
          <Text style={styles.challengeIcon}>⚔️</Text>
          <Text style={styles.challengeTitle}>DUEL CHALLENGE!</Text>
          <Text style={styles.challengeMsg}>
            <Text style={{ color: colors.orange }}>
              {challengerName}
            </Text>{" "}
            HAS CHALLENGED YOU TO A {gameType === "tug" ? "FAST-PACED MATH TUG OF WAR" : gameType === "quiz" ? "AI QUIZ" : gameType === "flags" ? "FLAG GUESSING" : gameType === "pong" ? "AIR HOCKEY (PONG)" : gameType === "ttt" ? "TIC-TAC-TOE" : "FAST-PACED MATH"} DUEL!
          </Text>
          <View style={{ width: "100%", gap: spacing.sm, marginTop: spacing.md }}>
            <CTAButton label="⚔️ ACCEPT DUEL" color="green" onPress={onAccept} />
            <CTAButton label="DECLINE" color="orange" variant="outline" onPress={onDecline} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

// Shared with OutgoingChallengeModal: identical card/challenge styling.
export const challengeStyles = StyleSheet.create({
  challengeModalContainer: {
    flex: 1,
    backgroundColor: overlay(0.85),
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
  },
  challengeCard: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
    shadowColor: colors.black,
    shadowOffset: { width: 6, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  challengeIcon: {
    fontSize: 64,
    marginBottom: spacing.sm,
  },
  challengeTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 32,
    color: colors.black,
    textAlign: "center",
    marginBottom: spacing.xs,
  },
  challengeMsg: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black + "80",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: spacing.lg,
  },
});

const styles = challengeStyles;
