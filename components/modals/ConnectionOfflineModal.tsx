import { View, Text, Modal, ActivityIndicator } from "react-native";
import Animated from "react-native-reanimated";
import { colors, layout, spacing , overlay } from "../../constants/theme";

interface ConnectionOfflineModalProps {
  visible: boolean;
  zoomInAnimation: any;
}

export function ConnectionOfflineModal({ visible, zoomInAnimation }: ConnectionOfflineModalProps) {
  if (!visible) return null;

  return (
    <Modal visible={true} transparent={true} animationType="fade" onRequestClose={() => {}}>
      <View
        style={{
          flex: 1,
          backgroundColor: overlay(0.96),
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
            borderColor: colors.wrong,
            padding: spacing.xl,
            alignItems: "center",
            width: "100%",
            maxWidth: 340,
            shadowColor: colors.wrong,
            shadowOffset: { width: 0, height: 0 },
            shadowOpacity: 1,
            shadowRadius: 20,
            elevation: 10,
          }}
        >
          <Text style={{ fontSize: 100, marginBottom: spacing.md, lineHeight: 100 }}>📶</Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 36, color: colors.wrong, textAlign: "center", lineHeight: 36 }}>
            CONNECTION LOST
          </Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.black, textAlign: "center", marginTop: spacing.md, lineHeight: 18, letterSpacing: 0.5 }}>
            DUELLIFY IS A REAL-TIME MULTIPLAYER DUELING ARENA. AN ACTIVE INTERNET CONNECTION IS REQUIRED TO DUEL RIVALS! ⚔️
          </Text>

          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.black + "80", textAlign: "center", marginTop: spacing.md }}>
            PLEASE CONNECT TO WIFI OR CELLULAR DATA. THE SCREEN WILL AUTOMATICALLY RECONNECT ONCE DETECTED.
          </Text>

          <View style={{ width: "100%", marginTop: spacing.xl }}>
            <ActivityIndicator size="small" color={colors.wrong} style={{ marginBottom: 4 }} />
            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.wrong, textAlign: "center", textTransform: "uppercase" }}>
              WAITING FOR NETWORK RECONNECTION...
            </Text>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}
