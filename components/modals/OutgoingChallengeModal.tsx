import { View, Text, Modal, StyleSheet } from "react-native";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton } from "../Button";

interface OutgoingChallengeModalProps {
  visible: boolean;
  status: string | undefined;
  challengedName: string;
  gameType?: string;
  onDismiss: () => void;
}

export function OutgoingChallengeModal({ visible, status, challengedName, gameType, onDismiss }: OutgoingChallengeModalProps) {
  if (!visible) return null;

  return (
    <Modal visible={true} transparent={true} animationType="slide">
      <View style={styles.challengeModalContainer}>
        <View style={[styles.challengeCard, { borderColor: status === "declined" ? colors.wrong : colors.green }]}>
          <Text style={styles.challengeIcon}>
            {status === "declined" ? "❌" : "⏳"}
          </Text>
          <Text style={styles.challengeTitle}>
            {status === "declined" ? "CHALLENGE DECLINED" : "CHALLENGE SENT!"}
          </Text>
          <Text style={styles.challengeMsg}>
            {status === "declined" ? (
              <>
                <Text style={{ color: colors.wrong }}>
                  {challengedName}
                </Text>{" "}
                DECLINED YOUR CHALLENGE.
              </>
            ) : (
              <>
                WAITING FOR{" "}
                <Text style={{ color: colors.orange }}>
                  {challengedName}
                </Text>{" "}
                TO ACCEPT YOUR {gameType === "tug" ? "MATH TUG OF WAR" : gameType === "quiz" ? "AI QUIZ" : gameType === "flags" ? "FLAG GUESSING" : "MATH"} CHALLENGE...
              </>
            )}
          </Text>
          <View style={{ width: "100%", gap: spacing.sm, marginTop: spacing.md }}>
            {status === "declined" ? (
              <CTAButton label="OK" color="green" onPress={onDismiss} />
            ) : (
              <CTAButton label="CANCEL CHALLENGE" color="orange" variant="outline" onPress={onDismiss} />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  challengeModalContainer: {
    flex: 1,
    backgroundColor: "rgba(10, 10, 10, 0.85)",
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
