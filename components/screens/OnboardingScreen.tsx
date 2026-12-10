import { View, Text, ScrollView, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, StyleSheet, Image } from "react-native";
import Animated, { FadeInDown, FadeInUp } from "react-native-reanimated";
import { colors, layout, spacing } from "../../constants/theme";
import type { Profile } from "../../lib/api";
import { CTAButton } from "../ui/Button";

interface OnboardingScreenProps {
  visible: boolean;
  name: string;
  setName: (name: string) => void;
  avatarColor: string;
  setAvatarColor: (color: string) => void;
  myProfile: Profile | null;
  showColorDropdown: boolean;
  setShowColorDropdown: (val: boolean) => void;
  handleSaveName: () => void;
  setScreenState: (screen: "onboarding" | "choose" | "duel-options" | "friends-list" | "leaderboard" | "streak") => void;
  isUsernameTaken?: boolean;
  isSaving?: boolean;
  errorMessage?: string | null;
}

export function OnboardingScreen({
  visible,
  name,
  setName,
  avatarColor,
  setAvatarColor,
  myProfile,
  showColorDropdown,
  setShowColorDropdown,
  handleSaveName,
  setScreenState,
  isUsernameTaken,
  isSaving,
  errorMessage,
}: OnboardingScreenProps) {
  if (!visible) return null;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={{ flex: 1 }}
    >
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bgBlack }}
        contentContainerStyle={{
          paddingTop: spacing.xl,
          paddingBottom: spacing.xxl,
          paddingHorizontal: layout.screenPaddingH,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header Title */}
        <Animated.View
          entering={FadeInDown.delay(50).springify()}
          style={{ alignItems: "center", marginBottom: spacing.lg }}
        >
          <Image
            source={require("../../assets/images/logo.png")}
            style={{ width: 80, height: 80, marginBottom: spacing.sm }}
            resizeMode="contain"
          />
          <Text style={[styles.title, { color: colors.white, fontSize: 32, lineHeight: 32 }]}>HERO PROFILE</Text>
        </Animated.View>

        {/* Profile Card Preview */}
        <Animated.View
          entering={FadeInDown.delay(100).springify()}
          style={{
            backgroundColor: colors.white,
            borderRadius: layout.borderRadius.lg,
            borderWidth: layout.cardBorderWidth,
            borderColor: colors.black,
            padding: spacing.md,
            flexDirection: "row",
            alignItems: "center",
            gap: spacing.md,
            marginBottom: spacing.md,
            shadowColor: colors.black,
            shadowOffset: { width: 4, height: 4 },
            shadowOpacity: 1,
            shadowRadius: 0,
            elevation: 3,
          }}
        >
          <View style={[
            styles.avatar,
            {
              width: 64,
              height: 64,
              borderRadius: 32,
              backgroundColor: colors[avatarColor as keyof typeof colors] || colors.green,
            }
          ]}>
            <Text style={[styles.avatarText, { fontSize: 32 }]}>
              {name ? name.charAt(0).toUpperCase() : "?"}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 22, color: colors.black }} numberOfLines={1}>
              {name || "ANONYMOUS HERO"}
            </Text>
            <Text style={{ fontFamily: "Anton_400Regular", fontSize: 12, color: colors.orange, textTransform: "uppercase" }}>
              🔥 Active Dueling Streak: {myProfile?.streakCount || 0} {(myProfile?.streakCount === 1) ? "DAY" : "DAYS"}
            </Text>
          </View>
        </Animated.View>

        {/* Profile Statistics Brief Card */}
        <Animated.View
          entering={FadeInDown.delay(150).springify()}
          style={{ marginBottom: spacing.md }}
        >
          <Text style={styles.label}>YOUR STATS BRIEF 🏆</Text>
          <View style={{ flexDirection: "row", gap: spacing.sm, marginTop: 4 }}>
            {/* Wins */}
            <View style={{
              flex: 1,
              backgroundColor: colors.green,
              borderWidth: 2,
              borderColor: colors.black,
              borderRadius: layout.borderRadius.md,
              paddingVertical: spacing.sm,
              alignItems: "center",
              shadowColor: colors.black,
              shadowOffset: { width: 3, height: 3 },
              shadowOpacity: 1,
              shadowRadius: 0,
              elevation: 2,
            }}>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "80" }}>WINS</Text>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black }}>{myProfile?.wins || 0}</Text>
            </View>

            {/* Losses */}
            <View style={{
              flex: 1,
              backgroundColor: colors.offwhite,
              borderWidth: 2,
              borderColor: colors.black,
              borderRadius: layout.borderRadius.md,
              paddingVertical: spacing.sm,
              alignItems: "center",
              shadowColor: colors.black,
              shadowOffset: { width: 3, height: 3 },
              shadowOpacity: 1,
              shadowRadius: 0,
              elevation: 2,
            }}>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "60" }}>LOSSES</Text>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black }}>{myProfile?.losses || 0}</Text>
            </View>

            {/* Win Rate */}
            <View style={{
              flex: 1,
              backgroundColor: colors.blue,
              borderWidth: 2,
              borderColor: colors.black,
              borderRadius: layout.borderRadius.md,
              paddingVertical: spacing.sm,
              alignItems: "center",
              shadowColor: colors.black,
              shadowOffset: { width: 3, height: 3 },
              shadowOpacity: 1,
              shadowRadius: 0,
              elevation: 2,
            }}>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "80" }}>WIN RATE</Text>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black }}>
                {((myProfile?.wins || 0) + (myProfile?.losses || 0)) > 0
                  ? Math.round(((myProfile?.wins || 0) / ((myProfile?.wins || 0) + (myProfile?.losses || 0))) * 100)
                  : 0}%
              </Text>
            </View>
          </View>
        </Animated.View>

        {/* Profile Settings (Name & Colors side-by-side) */}
        <Animated.View
          entering={FadeInUp.delay(200).springify()}
          style={{ marginBottom: spacing.lg, zIndex: 10 }}
        >
          <View style={{ flexDirection: "row", gap: spacing.md, alignItems: "flex-end" }}>
            {/* Left Column: Username Input */}
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>EDIT USERNAME</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="ENTER NICKNAME"
                placeholderTextColor={colors.white + "80"}
                maxLength={15}
                style={[styles.input, { marginBottom: 0, height: 50 }]}
              />
              {isUsernameTaken && (
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.wrong, marginTop: 6, textTransform: "uppercase" }}>
                  ⚠️ USERNAME ALREADY TAKEN
                </Text>
              )}
              {!isUsernameTaken && errorMessage && (
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.wrong, marginTop: 6, textTransform: "uppercase" }}>
                  ⚠️ {errorMessage}
                </Text>
              )}
            </View>

            {/* Right Column: Color Dropdown Select */}
            <View style={{ width: 130, position: "relative", alignItems: "center" }}>
              <Text style={styles.label}>
                AVATAR COLOR
              </Text>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => setShowColorDropdown(!showColorDropdown)}
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 25,
                  backgroundColor: colors[avatarColor as keyof typeof colors] || colors.green,
                  borderWidth: layout.cardBorderWidth,
                  borderColor: colors.black,
                  shadowColor: colors.black,
                  shadowOffset: { width: 3, height: 3 },
                  shadowOpacity: 1,
                  shadowRadius: 0,
                  elevation: 3,
                }}
              />

              {/* Dropdown Menu Options Popover */}
              {showColorDropdown && (
                <View style={{
                  position: "absolute",
                  top: 75,
                  right: 0,
                  width: 120,
                  backgroundColor: colors.white,
                  borderWidth: layout.cardBorderWidth,
                  borderColor: colors.black,
                  borderRadius: 12,
                  padding: 4,
                  zIndex: 999,
                  shadowColor: colors.black,
                  shadowOffset: { width: 4, height: 4 },
                  shadowOpacity: 1,
                  shadowRadius: 0,
                  elevation: 5,
                }}>
                  {["green", "purple", "orange", "yellow", "blue"].map((c) => {
                    const isSelected = avatarColor === c;
                    return (
                      <TouchableOpacity
                        key={c}
                        activeOpacity={0.7}
                        onPress={() => {
                          setAvatarColor(c);
                          setShowColorDropdown(false);
                        }}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingVertical: 8,
                          paddingHorizontal: spacing.sm,
                          backgroundColor: isSelected ? colors.offwhite : "transparent",
                          borderRadius: 6,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <View style={{
                            width: 12,
                            height: 12,
                            borderRadius: 6,
                            backgroundColor: colors[c as keyof typeof colors],
                            borderWidth: 1,
                            borderColor: colors.black,
                          }} />
                          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 12, color: colors.black, textTransform: "uppercase" }}>
                            {c}
                          </Text>
                        </View>
                        {isSelected && (
                          <Text style={{ fontSize: 10, color: colors.black }}>✓</Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        </Animated.View>

        {/* Action Buttons */}
        <View style={{ gap: spacing.md }}>
          <CTAButton
            label={isSaving ? "SAVING..." : "SAVE CHANGES 💾"}
            color="green"
            disabled={!name.trim() || name.trim().length < 2 || isUsernameTaken || isSaving}
            onPress={handleSaveName}
          />
          <CTAButton
            label="BACK TO ARENA ⚔️"
            color="white"
            variant="outline"
            onPress={() => setScreenState("choose")}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  title: {
    fontFamily: "Anton_400Regular",
    fontSize: 64,
    lineHeight: 64,
    textAlign: "center",
    textTransform: "uppercase",
  },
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
  label: {
    fontFamily: "Anton_400Regular",
    color: colors.white + "80",
    fontSize: 13,
    marginBottom: spacing.xs,
    letterSpacing: 0.5,
    textTransform: "uppercase",
  },
  input: {
    fontFamily: "Anton_400Regular",
    backgroundColor: colors.white,
    color: colors.black,
    fontSize: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: layout.borderRadius.md,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    shadowColor: colors.black,
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
});
