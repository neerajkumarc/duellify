import { Stack, useRouter } from "expo-router";
import { View, Text, StyleSheet } from "react-native";
import { colors, fonts, layout, spacing } from "../constants/theme";
import { CTAButton } from "../components/ui/Button";

export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ title: "Page Not Found | Duellify" }} />
      <View style={styles.container}>
        <Text style={styles.emoji}>🗺️</Text>
        <Text style={styles.title}>LOST ARENA</Text>
        <Text style={styles.subtitle}>This duel room does not exist.</Text>
        <CTAButton label="⚔️ BACK HOME" color="green" onPress={() => router.replace("/")} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.black,
    alignItems: "center",
    justifyContent: "center",
    padding: layout.screenPaddingH,
    gap: spacing.md,
  },
  emoji: { fontSize: 48 },
  title: {
    fontFamily: fonts.display,
    fontSize: 36,
    color: colors.white,
    textTransform: "uppercase",
  },
  subtitle: {
    fontFamily: fonts.display,
    fontSize: 14,
    color: colors.white + "80",
    textTransform: "uppercase",
    marginBottom: spacing.md,
  },
});
