import { useEffect } from "react";
import {
  DarkTheme,
  ThemeProvider,
} from "@react-navigation/native";
import "../global.css";
import { useFonts, Anton_400Regular } from "@expo-google-fonts/anton";
import { Stack } from "expo-router";
import Head from "expo-router/head";
import { StatusBar } from "expo-status-bar";
import "react-native-reanimated";
import { View, Platform, StyleSheet } from "react-native";
import { colors } from "../constants/theme";

const customDark = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.black,
    card: colors.white,
    text: colors.white,
    border: colors.black,
    primary: colors.green,
  },
};

export default function RootLayout() {
  const [loaded] = useFonts({
    Anton_400Regular,
  });

  useEffect(() => {
    if (Platform.OS === "web" && "serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("/sw.js")
          .then((registration) => {
            console.log("Service Worker registered with scope:", registration.scope);
          })
          .catch((error) => {
            console.error("Service Worker registration failed:", error);
          });
      });
    }
  }, []);

  if (!loaded) {
    return null;
  }

  return (
    <ThemeProvider value={customDark}>
      <Head>
        <title>Duellify</title>
        <meta name="description" content="Enter the ultimate multiplayer arena! Duel your friends in real-time fast-paced math calculations and tug of war battles." />
        <meta name="keywords" content="math duel, tug of war, educational games, multiplayer math, real-time math arena" />
        <meta property="og:title" content="Duellify" />
        <meta property="og:description" content="Duel your friends in real-time fast-paced math battles and tug of war challenges." />
        <meta name="twitter:card" content="summary_large_image" />
        <link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>⚔️</text></svg>" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#0a0a0a" />
      </Head>
      <View style={styles.outerContainer}>
        <View style={styles.innerContainer}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.black },
              animation: "slide_from_right",
            }}
          >
            <Stack.Screen name="index" options={{ title: "Duellify ⚔️ Choose Your Duel" }} />
            <Stack.Screen name="lobby/[roomId]" options={{ title: "Duellify Lobby ⏳" }} />
            <Stack.Screen name="duel/[roomId]" options={{ title: "⚔️ Math Duel Arena ⚔️" }} />
            <Stack.Screen name="+not-found" options={{ title: "Page Not Found | Duellify" }} />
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
    backgroundColor: colors.black,
    alignItems: "center",
  },
  innerContainer: {
    flex: 1,
    width: "100%",
    maxWidth: 768,
    backgroundColor: colors.black,
  }
});
