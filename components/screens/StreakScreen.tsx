import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { colors, layout, spacing } from "../../constants/theme";
import type { Profile } from "../../lib/api";

interface StreakScreenProps {
  visible: boolean;
  myProfile: Profile | null;
  isMobile: boolean;
  setScreenState: (screen: "onboarding" | "choose" | "duel-options" | "friends-list" | "leaderboard" | "streak") => void;
}

export function StreakScreen({
  visible,
  myProfile,
  isMobile,
  setScreenState,
}: StreakScreenProps) {
  if (!visible) return null;

  return (
    <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
      {/* Back Button */}
      <TouchableOpacity
        onPress={() => setScreenState("choose")}
        activeOpacity={0.7}
        style={[styles.backButton, { marginBottom: spacing.md }]}
      >
        <Text style={styles.backButtonText}>← BACK</Text>
      </TouchableOpacity>

      {/* Title */}
      <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.md, alignItems: "center" }}>
        <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36, textAlign: "center" }]}>
          DAILY
        </Text>
        <Text style={[styles.title, { color: colors.orange, fontSize: 48, lineHeight: 48, textAlign: "center" }]}>
          STREAK 🔥
        </Text>
      </Animated.View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: spacing.sm }}
        showsVerticalScrollIndicator={false}
      >
        {/* Side-by-Side Responsive Content Container */}
        <View style={{ flexDirection: isMobile ? "column" : "row", gap: spacing.md, justifyContent: "center", alignItems: isMobile ? "center" : "flex-start", width: "100%", marginTop: spacing.xs }}>
          {/* Left Column: Streak Counter & Rules */}
          <View style={{ flex: isMobile ? undefined : 1, maxWidth: isMobile ? 320 : 280, gap: spacing.sm, width: "100%", alignSelf: "center" }}>
            {/* Streak Counter Card */}
            <Animated.View
              entering={FadeInDown.delay(100).springify()}
              style={{
                backgroundColor: colors.white,
                borderRadius: layout.borderRadius.xl,
                paddingVertical: isMobile ? spacing.md : 50,
                paddingHorizontal: spacing.sm,
                borderWidth: layout.cardBorderWidth,
                borderColor: colors.black,
                alignItems: "center",
                justifyContent: "center",
                shadowColor: colors.orange,
                shadowOffset: { width: 3, height: 3 },
                shadowOpacity: 1,
                shadowRadius: 0,
                elevation: 3,
                width: "100%",
              }}
            >
              <Text style={{ fontSize: 44, marginBottom: 4 }}>🔥</Text>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 22, color: colors.black, lineHeight: 22, textAlign: "center" }}>
                {myProfile?.streakCount || 0} DAY STREAK
              </Text>
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 9, color: colors.orange, letterSpacing: 0.5, marginTop: 4, textAlign: "center" }}>
                {(myProfile?.streakCount || 0) > 0 ? "KEEP THE FLAME BURNING! ⚡" : "PLAY A DUEL TODAY TO START! ⚔️"}
              </Text>
            </Animated.View>

            {/* Streak Guidelines Info Card */}
            <Animated.View
              entering={FadeInDown.delay(300).springify()}
              style={{
                backgroundColor: colors.white,
                borderRadius: layout.borderRadius.lg,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.sm,
                borderWidth: layout.cardBorderWidth,
                borderColor: colors.black,
                shadowColor: colors.black,
                shadowOffset: { width: 2, height: 2 },
                shadowOpacity: 1,
                shadowRadius: 0,
                elevation: 2,
                gap: 4,
                width: "100%",
              }}
            >
              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black, marginBottom: 2 }}>
                STREAK RULES 🛡️
              </Text>
              <View style={{ gap: 2 }}>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "A0", lineHeight: 12 }}>
                  • Play at least one match daily to extend your streak.
                </Text>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.black + "A0", lineHeight: 12 }}>
                  • Missing a day cools down and resets your streak to 0.
                </Text>
              </View>
            </Animated.View>
          </View>

          {/* Right Column: Calendar */}
          <View style={{ flex: isMobile ? undefined : 1.2, maxWidth: 320, width: "100%", alignSelf: "center" }}>
            {/* Calendar Card */}
            <Animated.View
              entering={FadeInDown.delay(200).springify()}
              style={{
                backgroundColor: colors.white + "0D",
                borderRadius: layout.borderRadius.xl,
                borderWidth: 2,
                borderColor: colors.white + "1F",
                padding: spacing.md,
                width: "100%",
              }}
            >
              {/* Calendar Month Header */}
              {(() => {
                const today = new Date();
                const currentYear = today.getFullYear();
                const currentMonth = today.getMonth();
                const monthNames = [
                  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
                  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
                ];
                const currentMonthName = monthNames[currentMonth];

                const getDaysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
                const getFirstDayOfMonth = (y: number, m: number) => new Date(y, m, 1).getDay();

                const daysCount = getDaysInMonth(currentYear, currentMonth);
                const startOffset = getFirstDayOfMonth(currentYear, currentMonth);

                const cells: Array<{ day: number | null; dateStr: string | null }> = [];
                for (let i = 0; i < startOffset; i++) {
                  cells.push({ day: null, dateStr: null });
                }
                for (let d = 1; d <= daysCount; d++) {
                  const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                  cells.push({ day: d, dateStr });
                }

                const streakDaysStr = myProfile?.streakDays || "";
                const streakDaysList = streakDaysStr ? streakDaysStr.split(",") : [];

                const todayStr = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

                return (
                  <View>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.sm }}>
                      <Text style={{ fontFamily: "Anton_400Regular", fontSize: 16, color: colors.white }}>
                        {currentMonthName} {currentYear}
                      </Text>
                      <View style={{ backgroundColor: colors.orange, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 }}>
                        <Text style={{ fontFamily: "Anton_400Regular", fontSize: 9, color: colors.white }}>CALENDAR</Text>
                      </View>
                    </View>

                    {/* Weekday Labels */}
                    <View style={{ flexDirection: "row", marginBottom: 6 }}>
                      {["S", "M", "T", "W", "T", "F", "S"].map((dayName, idx) => (
                        <View key={idx} style={{ width: "14.28%", alignItems: "center" }}>
                          <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.white + "60" }}>
                            {dayName}
                          </Text>
                        </View>
                      ))}
                    </View>

                    {/* Day Grid */}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 4 }}>
                      {cells.map((cell, idx) => {
                        if (!cell.day) {
                          return <View key={idx} style={{ width: "14.28%", aspectRatio: 1.1 }} />;
                        }

                        const isPlayed = cell.dateStr && streakDaysList.includes(cell.dateStr);
                        const isToday = cell.dateStr === todayStr;

                        return (
                          <View key={idx} style={{ width: "14.28%", aspectRatio: 1.1, padding: 2.5 }}>
                            <View
                              style={{
                                flex: 1,
                                borderRadius: 8,
                                justifyContent: "center",
                                alignItems: "center",
                                borderWidth: isToday ? 1.5 : 1,
                                borderColor: isPlayed
                                  ? colors.orange
                                  : isToday
                                    ? colors.orange
                                    : colors.white + "1F",
                                backgroundColor: isPlayed
                                  ? colors.orange
                                  : isToday
                                    ? colors.orange + "20"
                                    : colors.white + "0A",
                              }}
                            >
                              <Text
                                style={{
                                  fontFamily: "Anton_400Regular",
                                  fontSize: 12,
                                  color: isPlayed ? colors.white : isToday ? colors.orange : colors.white + "D0",
                                }}
                              >
                                {cell.day}
                              </Text>
                              {isPlayed && (
                                <Text style={{ fontSize: 6, marginTop: -3 }}>🔥</Text>
                              )}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })()}
            </Animated.View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  backButton: {
    alignSelf: "flex-start",
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
  },
  backButtonText: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black,
  },
  title: {
    fontFamily: "Anton_400Regular",
    fontSize: 64,
    lineHeight: 64,
    textAlign: "center",
    textTransform: "uppercase",
  },
});
