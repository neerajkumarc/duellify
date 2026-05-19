import {
  DarkTheme,
  ThemeProvider,
} from "@react-navigation/native";
import "../global.css";
import { useFonts, Anton_400Regular } from "@expo-google-fonts/anton";
import { Stack } from "expo-router";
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
              contentStyle: { backgroundColor: colors.black },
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
