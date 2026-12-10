import { View, Text, Modal } from "react-native";
import { colors, spacing } from "../../constants/theme";
import { CTAButton } from "../ui/Button";
import { challengeStyles as styles } from "./IncomingChallengeModal";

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
    <Modal visible={true} transparent={true} animationType="slide" onRequestClose={onDismiss}>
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
                TO ACCEPT YOUR {gameType === "tug" ? "MATH TUG OF WAR" : gameType === "quiz" ? "AI QUIZ" : gameType === "flags" ? "FLAG GUESSING" : gameType === "pong" ? "AIR HOCKEY (PONG)" : gameType === "ttt" ? "TIC-TAC-TOE" : "MATH"} CHALLENGE...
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

