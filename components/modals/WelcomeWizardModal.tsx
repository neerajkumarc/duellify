import { View, Text, Modal, TextInput, Image, StyleSheet } from "react-native";
import Animated from "react-native-reanimated";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { CTAButton } from "../ui/Button";

interface WelcomeWizardModalProps {
  visible: boolean;
  name: string;
  setName: (name: string) => void;
  avatarColor: string;
  zoomInAnimation: any;
  onContinue: () => void;
  isUsernameTaken?: boolean;
  errorMessage?: string | null;
}

export function WelcomeWizardModal({
  visible,
  name,
  setName,
  avatarColor,
  zoomInAnimation,
  onContinue,
  isUsernameTaken,
  errorMessage,
}: WelcomeWizardModalProps) {
  if (!visible) return null;

  return (
    <Modal visible={true} transparent={true} animationType="fade" onRequestClose={() => {}}>
      <View
        style={{
          flex: 1,
          backgroundColor: overlay(0.98),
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
            padding: spacing.xl,
            alignItems: "center",
            width: "100%",
            maxWidth: 360,
          }}
        >
          <Image
            source={require("../../assets/images/logo.png")}
            style={{ width: 90, height: 90, marginBottom: spacing.sm }}
            resizeMode="contain"
          />

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 36, color: colors.orange, textAlign: "center", lineHeight: 36 }}>
            WELCOME HERO!
          </Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black + "B0", textAlign: "center", marginTop: spacing.xs, textTransform: "uppercase" }}>
            Ready to enter the Duellify Arena?
          </Text>

          {/* Default Profile Preview Card */}
          <View style={{
            marginVertical: spacing.lg,
            padding: spacing.md,
            backgroundColor: colors.black,
            borderRadius: layout.borderRadius.md,
            borderWidth: 2,
            borderColor: colors.orange,
            flexDirection: "row",
            alignItems: "center",
            alignSelf: "stretch",
            gap: spacing.md,
          }}>
            {/* Left Column: Avatar Initial */}
            <View style={[
              styles.avatar,
              {
                width: 60,
                height: 60,
                borderRadius: 30,
                backgroundColor: colors[avatarColor as keyof typeof colors] || colors.orange,
              }
            ]}>
              <Text style={[styles.avatarText, { fontSize: 28 }]}>
                {name ? name.charAt(0).toUpperCase() : "?"}
              </Text>
            </View>

            {/* Right Column: Title + Edit Nickname TextInput */}
            <View style={{ flex: 1, alignItems: "flex-start" }}>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.white + "80", marginBottom: 4, textTransform: "uppercase" }}>
                YOUR NICKNAME 🛡️
              </Text>
              <TextInput
                value={name}
                onChangeText={setName}
                maxLength={15}
                placeholder="CHOOSE A NICKNAME"
                placeholderTextColor={colors.white + "40"}
                style={{
                  backgroundColor: colors.white + "12",
                  borderWidth: 1.5,
                  borderColor: colors.white + "20",
                  borderRadius: 8,
                  paddingHorizontal: spacing.sm,
                  paddingVertical: 8,
                  fontSize: 15,
                  fontFamily: "Anton_400Regular",
                  color: colors.white,
                  width: "100%",
                }}
              />
              {isUsernameTaken && (
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.wrong, marginTop: 4, textTransform: "uppercase" }}>
                  ⚠️ NICKNAME ALREADY TAKEN
                </Text>
              )}
              {!isUsernameTaken && errorMessage && (
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.wrong, marginTop: 4, textTransform: "uppercase" }}>
                  ⚠️ {errorMessage}
                </Text>
              )}
            </View>
          </View>

          <View style={{ width: "100%" }}>
            <CTAButton
              label="CONTINUE & PLAY ⚔️"
              color="orange"
              disabled={!name.trim() || isUsernameTaken}
              onPress={onContinue}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
  },
  avatarText: {
    fontFamily: "Anton_400Regular",
    fontSize: 28,
    color: colors.black,
  },
});
