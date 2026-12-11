import { useEffect, useState, type PropsWithChildren } from "react";
import {
  DarkTheme,
  ThemeProvider,
} from "@react-navigation/native";
import "../global.css";
import { useFonts, Anton_400Regular } from "@expo-google-fonts/anton";
import { FontDisplay } from "expo-font";
import { Stack } from "expo-router";
import Head from "expo-router/head";
import { StatusBar } from "expo-status-bar";
import "react-native-reanimated";
import { View, Platform, StyleSheet } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, spacing } from "../constants/theme";
import { loadSoundPreference, preloadSounds } from "../lib/sounds";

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
  // On web, load Anton from the preloaded same-origin copy in public/fonts
  // (see app/+html.tsx preload link) with font-display: block, so the browser
  // fetches it in parallel with the JS bundle instead of after React mounts.
  const [loaded, fontError] = useFonts({
    Anton_400Regular:
      Platform.OS === "web"
        ? { uri: "/fonts/Anton_400Regular.ttf", display: FontDisplay.BLOCK }
        : Anton_400Regular,
  });
  const [webFontReady, setWebFontReady] = useState(Platform.OS !== "web");

  useEffect(() => {
    void loadSoundPreference();
    // Create (and start loading) all SFX players now, so no sound pays its
    // load cost at the moment it's first triggered during a duel.
    preloadSounds();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web" || !loaded || webFontReady) return;
    let cancelled = false;
    const confirmLoaded = async () => {
      try {
        // expo-font resolves early on Safari/Firefox/Edge (its FontObserver
        // finger-check is unsupported there), which rendered fallback-font
        // text that visibly swapped once Anton arrived. Confirm against the
        // Font Loading API instead; the timeout only guards a hung load.
        const fonts = document.fonts;
        if (fonts?.load) {
          await Promise.race([
            fonts.load('20px "Anton_400Regular"'),
            new Promise((resolve) => setTimeout(resolve, 2500)),
          ]);
        }
      } catch {
        // Fall through and reveal the app rather than blocking forever.
      }
      if (!cancelled) setWebFontReady(true);
    };
    void confirmLoaded();
    return () => {
      cancelled = true;
    };
  }, [loaded, webFontReady]);

  // Service worker registration + self-update. The SW precaches the bundle
  // with skipWaiting/clientsClaim, so after a deploy a new SW takes control
  // in the background — but an already-open page keeps running the OLD JS
  // until it reloads (e.g. users kept seeing the pre-launch greyed-out
  // "COMING SOON" Flag Guessing card long after flags went live). Force an
  // update check on load and reload once when a new SW claims the page, so
  // stale tabs land on the fresh bundle by themselves. The reload is limited
  // to the home route so it never yanks a player mid-lobby/mid-duel, and to
  // once per session to avoid any reload loop.
  useEffect(() => {
    if (Platform.OS !== "web" || !("serviceWorker" in navigator)) return;

    const RELOAD_FLAG = "duellify-sw-reloaded";
    const hadControllerOnLoad = !!navigator.serviceWorker.controller;

    const onControllerChange = () => {
      if (!hadControllerOnLoad) return; // first-ever SW claim: page is already fresh
      if (window.location.pathname !== "/") return; // never interrupt a lobby/duel
      try {
        if (sessionStorage.getItem(RELOAD_FLAG)) return;
        sessionStorage.setItem(RELOAD_FLAG, "1");
      } catch {
        return;
      }
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    let updateTimer: ReturnType<typeof setInterval> | null = null;
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        // Don't trust HTTP cache for the SW script check.
        registration.update().catch(() => {});
        updateTimer = setInterval(
          () => registration.update().catch(() => {}),
          30 * 60 * 1000,
        );
      })
      .catch((error) => {
        console.error("Service Worker registration failed:", error);
      });

    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      if (updateTimer) clearInterval(updateTimer);
    };
  }, []);

  // Paint nothing (but the themed background) until Anton is actually usable:
  // any text rendered with the fallback font now would visibly swap fonts a
  // frame later. If font loading errored, reveal the app with fallback fonts
  // instead of blocking forever.
  if ((!loaded && !fontError) || (Platform.OS === "web" && loaded && !webFontReady)) {
    return <View style={{ flex: 1, backgroundColor: colors.black }} />;
  }

  return (
    <SafeAreaProvider>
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
        <meta name="theme-color" content={colors.black} />
      </Head>
      <InsetsContainer>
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
            <Stack.Screen name="daily" options={{ title: "Daily Challenge | Duellify" }} />
            <Stack.Screen name="profile/[id]" options={{ title: "Player Profile | Duellify" }} />
            <Stack.Screen name="+not-found" options={{ title: "Page Not Found | Duellify" }} />
          </Stack>
        </View>
      </InsetsContainer>
      <StatusBar style="light" />
    </ThemeProvider>
    </SafeAreaProvider>
  );
}

// Screens already pad layout top by spacing.xl (32) and assume the status
// bar fits inside it. Only add the part of the real inset that exceeds what
// screens already reserve — full SafeAreaView padding would double it.
function InsetsContainer({ children }: PropsWithChildren) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.outerContainer,
        {
          paddingTop: Math.max(0, insets.top - spacing.xl),
          paddingBottom: Math.max(0, insets.bottom - spacing.md),
        },
      ]}
    >
      {children}
    </View>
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
