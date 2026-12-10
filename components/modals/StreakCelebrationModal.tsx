import { View, Text, Modal } from "react-native";
import Animated from "react-native-reanimated";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { CTAButton } from "../ui/Button";

interface StreakCelebrationModalProps {
  visible: boolean;
  streakCount: number;
  zoomInAnimation: any;
  onClose: () => void;
}

export function StreakCelebrationModal({ visible, streakCount, zoomInAnimation, onClose }: StreakCelebrationModalProps) {
  if (!visible) return null;

  return (
    <Modal visible={true} transparent={true} animationType="fade" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: overlay(0.95),
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: layout.screenPaddingH,
        }}
      >
        <Animated.View
          entering={zoomInAnimation}
          style={{
            backgroundColor: colors.white,
            borderRadius: layout.borderRadius.xl,
            borderWidth: 4,
            borderColor: colors.orange,
            padding: spacing.xl,
            alignItems: "center",
            width: "100%",
            maxWidth: 340,
            shadowColor: colors.orange,
            shadowOffset: { width: 0, height: 0 },
            shadowOpacity: 1,
            shadowRadius: 20,
            elevation: 10,
          }}
        >
          <Text style={{ fontSize: 120, marginBottom: spacing.md, lineHeight: 120 }}>🔥</Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 44, color: colors.orange, textAlign: "center", lineHeight: 44 }}>
            STREAK ALIVE!
          </Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black, textAlign: "center", marginTop: spacing.sm }}>
            {streakCount || 1} {streakCount === 1 ? "DAY" : "DAYS"} IN A ROW
          </Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black + "80", textAlign: "center", marginTop: spacing.md, letterSpacing: 0.5 }}>
            YOU PLAYED YOUR FIRST DUEL OF THE DAY! KEEP UP THE INCREDIBLE PACE! ⚡
          </Text>

          <View style={{ width: "100%", marginTop: spacing.xl }}>
            <CTAButton
              label="LET'S GO! ⚡"
              color="orange"
              onPress={onClose}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}
