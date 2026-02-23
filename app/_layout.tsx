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
    background: "#000",
    card: "#09090b",
    text: "#f0f0f0",
    border: "#27272a",
    primary: "#22cc88",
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
              contentStyle: { backgroundColor: "#000" },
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
    backgroundColor: "#000", // Background color for the area outside the 768px container
    alignItems: "center",
  },
  innerContainer: {
    flex: 1,
    width: "100%",
    maxWidth: 768,
    backgroundColor: "#000",
    // Adding a subtle border on web to distinguish the container
    ...(Platform.OS === 'web' ? {
      borderColor: "#27272a",
    } : {}),
  }
});
