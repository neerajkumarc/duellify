import {
  DarkTheme,
  ThemeProvider,
} from "@react-navigation/native";
import "../global.css";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import "react-native-reanimated";
import { View, Platform, StyleSheet } from "react-native";

const customDark = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: "#0f172a",
    card: "#1e293b",
    text: "#f8fafc",
    border: "#334155",
    primary: "#a3e635",
  },
};

export default function RootLayout() {
  const [loaded] = useFonts({
    SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
  });

  if (!loaded) {
    return null;
  }

  return (
    <ThemeProvider value={customDark}>
      <View style={styles.outerContainer}>
        <View style={styles.innerContainer}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: "#0f172a" },
              animation: "slide_from_right",
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="lobby/[roomId]" />
            <Stack.Screen name="duel/[roomId]" />
            <Stack.Screen name="+not-found" />
          </Stack>
        </View>
      </View>
      <StatusBar style="light" />
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  outerContainer: {
    flex: 1,
    backgroundColor: "#0f172a", // Background color for the area outside the 768px container
    alignItems: "center",
  },
  innerContainer: {
    flex: 1,
    width: "100%",
    maxWidth: 768,
    backgroundColor: "#0f172a",
    // Adding a subtle border on web to distinguish the container
    ...(Platform.OS === 'web' ? {
      borderColor: "#334155",
    } : {}),
  }
});
