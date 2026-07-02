import { useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, Image, StyleSheet, ActivityIndicator } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { colors, layout, spacing } from "../../constants/theme";

interface ChooseScreenProps {
  visible: boolean;
  name: string;
  avatarColor: string;
  myProfile: any;
  pendingCount: number;
  onlineProfiles: any[];
  onlineData: any;
  onlineLimit: number;
  setOnlineLimit: (updater: number | ((prev: number) => number)) => void;
  setSelectedGame: (game: "math" | "tug" | "quiz") => void;
  setSelectedUser: (user: any) => void;
  setShowUserModal: (val: boolean) => void;
  setScreenState: any;
  setCameFromGameSelection: (val: boolean) => void;
}

export function ChooseScreen({
  visible,
  name,
  avatarColor,
  myProfile,
  pendingCount,
  onlineProfiles,
  onlineData,
  onlineLimit,
  setOnlineLimit,
  setSelectedGame,
  setSelectedUser,
  setShowUserModal,
  setScreenState,
  setCameFromGameSelection,
}: ChooseScreenProps) {
  const [showBetaWarning, setShowBetaWarning] = useState(false);

  if (!visible) return null;

  const getStatusColor = (status?: string) => {
    switch (status) {
      case "in-game":
        return colors.orange;
      case "in-lobby":
        return colors.yellow;
      default:
        return colors.green;
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bgBlack }}
      contentContainerStyle={{ paddingTop: spacing.xl, paddingBottom: spacing.xxxl }}
      showsVerticalScrollIndicator={false}
    >
      {/* Profile Header */}
      <Animated.View
        entering={FadeInDown.delay(50).springify()}
        style={{ marginBottom: spacing.md, paddingHorizontal: layout.screenPaddingH }}
      >
        {/* Top Row: User Avatar & Username Details */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md }}>
          <TouchableOpacity
            onPress={() => setScreenState("onboarding")}
            activeOpacity={0.7}
            style={{ flexDirection: "row", alignItems: "center", flex: 1 }}
          >
            <View style={[styles.avatar, { backgroundColor: colors[avatarColor as keyof typeof colors] || colors.green }]}>
              <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
            </View>
            <View style={{ marginLeft: spacing.md, flex: 1 }}>
              <Text style={styles.profileName} numberOfLines={1}>{name}</Text>
              <Text style={{ color: colors.green, fontFamily: "Anton_400Regular", fontSize: 14 }}>
                ✏️ EDIT USERNAME
              </Text>
            </View>
          </TouchableOpacity>

          {/* Streak Badge on Username Row */}
          <TouchableOpacity
            onPress={() => setScreenState("streak")}
            activeOpacity={0.8}
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: colors.orange,
              paddingHorizontal: spacing.sm,
              paddingVertical: 6,
              borderRadius: layout.borderRadius.pill,
              borderWidth: 2,
              borderColor: colors.black,
              gap: 4,
              shadowColor: colors.black,
              shadowOffset: { width: 3, height: 3 },
              shadowOpacity: 1,
              shadowRadius: 0,
              elevation: 3,
            }}
          >
            <Text style={{ fontSize: 16 }}>🔥</Text>
            <Text style={{ fontFamily: "Anton_400Regular", color: colors.white, fontSize: 14 }}>
              {myProfile?.streakCount || 0} {myProfile?.streakCount === 1 ? "DAY" : "DAYS"}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Bottom Row: Quick Navigation Badges */}
        <View style={{ flexDirection: "row", gap: spacing.xs }}>
          {/* Leaderboard Button */}
          <TouchableOpacity
            onPress={() => setScreenState("leaderboard")}
            activeOpacity={0.7}
            style={[styles.friendsNavBtn, { backgroundColor: colors.yellow, flex: 1, justifyContent: "center" }]}
          >
            <Ionicons name="trophy" size={20} color={colors.black} />
            <Text style={styles.friendsNavText} numberOfLines={1}>RANK</Text>
          </TouchableOpacity>

          {/* Friends Button */}
          <TouchableOpacity
            onPress={() => {
              setCameFromGameSelection(false);
              setScreenState("friends-list");
            }}
            activeOpacity={0.7}
            style={[styles.friendsNavBtn, { flex: 1, justifyContent: "center" }]}
          >
            <Ionicons name="people" size={20} color={colors.black} />
            <Text style={styles.friendsNavText} numberOfLines={1}>FRIENDS</Text>
            {pendingCount > 0 && (
              <View style={styles.friendsBadge}>
                <Text style={styles.friendsBadgeText}>{pendingCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* Stories Bar (Online Users) */}
      <View style={styles.storiesContainer}>
        <Text style={styles.storiesTitle}>ONLINE PLAYERS</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.storiesScroll}
          scrollEventThrottle={400}
          onScroll={({ nativeEvent }) => {
            const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
            const paddingToRight = 100;
            const isCloseToRight = layoutMeasurement.width + contentOffset.x >= contentSize.width - paddingToRight;
            if (isCloseToRight) {
              const currentCount = onlineData?.profiles?.length || 0;
              if (currentCount >= onlineLimit) {
                setOnlineLimit((prev) => prev + 20);
              }
            }
          }}
        >
          {/* Me (First Story) */}
          <TouchableOpacity
            onPress={() => setScreenState("onboarding")}
            activeOpacity={0.8}
            style={styles.storyWrapper}
          >
            <View style={[styles.storyRing, { borderColor: colors.green }]}>
              <View style={[styles.storyAvatar, { backgroundColor: colors[avatarColor as keyof typeof colors] || colors.green }]}>
                <Text style={styles.storyText}>{name.charAt(0).toUpperCase()}</Text>
              </View>
              <View style={styles.storyPencil}>
                <Ionicons name="pencil" size={10} color={colors.white} />
              </View>
            </View>
            <Text style={styles.storyName}>YOU</Text>
          </TouchableOpacity>

          {/* Other Online Players */}
          {onlineProfiles.length === 0 ? (
            <View style={styles.noPlayersStory}>
              <Text style={styles.noPlayersStoryText}>WAITING FOR PLAYERS... ⏳</Text>
            </View>
          ) : (
            onlineProfiles.map((p: any) => (
              <TouchableOpacity
                key={p.id}
                onPress={() => {
                  setSelectedUser(p);
                  setShowUserModal(true);
                }}
                activeOpacity={0.8}
                style={styles.storyWrapper}
              >
                <View style={[styles.storyRing, { borderColor: getStatusColor(p.status) }]}>
                  <View style={[styles.storyAvatar, { backgroundColor: colors[p.avatarColor as keyof typeof colors] || colors.purple }]}>
                    <Text style={styles.storyText}>{p.name.charAt(0).toUpperCase()}</Text>
                  </View>
                </View>
                <Text style={styles.storyName} numberOfLines={1}>
                  {p.name}
                </Text>
              </TouchableOpacity>
            ))
          )}

          {/* Horizontal Scroll Loader Indicator */}
          {onlineData?.profiles && onlineData.profiles.length >= onlineLimit && (
            <View style={{ justifyContent: "center", alignItems: "center", paddingHorizontal: spacing.md }}>
              <ActivityIndicator size="small" color={colors.green} />
              <Text style={{ fontFamily: "Anton_400Regular", color: colors.white + "50", fontSize: 10, marginTop: 4 }}>
                MORE
              </Text>
            </View>
          )}
        </ScrollView>
      </View>

      {/* Redesigned Title Header with Custom Logo */}
      <Animated.View
        entering={FadeInDown.delay(100).springify()}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.md,
          marginBottom: spacing.md,
          paddingHorizontal: layout.screenPaddingH,
        }}
      >
        <Image
          source={require("../../assets/images/logo.png")}
          style={{ width: 68, height: 68 }}
          resizeMode="contain"
        />
        <View>
          <Text style={[styles.title, { color: colors.white, fontSize: 32, lineHeight: 32, textAlign: "left" }]}>
            CHOOSE YOUR
          </Text>
          <Text style={[styles.title, { color: colors.green, fontSize: 44, lineHeight: 44, textAlign: "left" }]}>
            DUEL
          </Text>
        </View>
      </Animated.View>

      {/* Game cards */}
      <View style={{ paddingHorizontal: layout.screenPaddingH, gap: spacing.md }}>
        {/* Math Duel Card */}
        <Animated.View entering={FadeInDown.delay(150).springify()}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("math");
              setScreenState("duel-options");
            }}
            activeOpacity={0.8}
            style={[styles.card, { backgroundColor: colors.white, marginBottom: 0 }]}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTag}>FAST-PACED</Text>
                <Text style={styles.cardTitle}>MATH DUEL</Text>
                <Text style={styles.cardSubtitle}>OUTSMART RIVALS IN CALCULATION</Text>
              </View>
              <Text style={{ fontSize: 48 }}>🧮</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Tug Of War Card */}
        <Animated.View entering={FadeInDown.delay(175).springify()}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("tug");
              setScreenState("duel-options");
            }}
            activeOpacity={0.8}
            style={[styles.card, { backgroundColor: colors.white, marginBottom: 0 }]}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTag, { backgroundColor: colors.orange, color: colors.white }]}>RAPID FIRE</Text>
                <Text style={styles.cardTitle}>TUG OF WAR</Text>
                <Text style={styles.cardSubtitle}>PULL THE ROPE BY SOLVING MATH FASTER</Text>
              </View>
              <Text style={{ fontSize: 48 }}>🪢</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* AI Quiz Card */}
        <Animated.View entering={FadeInDown.delay(185).springify()}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("quiz");
              setScreenState("duel-options");
            }}
            activeOpacity={0.8}
            style={[styles.card, { backgroundColor: colors.white, marginBottom: 0 }]}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", marginBottom: spacing.xs }}>
                  <Text style={[styles.cardTag, { backgroundColor: colors.blue, color: colors.black, marginBottom: 0 }]}>AI POWERED</Text>
                  <Text style={[styles.cardTag, { backgroundColor: colors.green, color: colors.black, marginBottom: 0 }]}>NEW</Text>
                  <TouchableOpacity
                    onPress={(e) => {
                      e.stopPropagation();
                      setShowBetaWarning(!showBetaWarning);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.cardTag, { backgroundColor: colors.yellow, color: colors.black, marginBottom: 0 }]}>BETA</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.cardTitle}>AI TOPIC QUIZ</Text>
                <Text style={styles.cardSubtitle}>ANSWER AI-GENERATED TOPIC QUESTIONS</Text>
                {showBetaWarning && (
                  <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.wrong, marginTop: spacing.xs }}>
                    ⚠️ EXPERIMENTAL: MAY HAVE BUGS / UNEXPECTED QUESTIONS
                  </Text>
                )}
              </View>
              <Text style={{ fontSize: 48 }}>🧠</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Flag Guessing Card */}
        <Animated.View entering={FadeInDown.delay(200).springify()}>
          <View style={[styles.card, { backgroundColor: colors.offwhite, opacity: 0.8, marginBottom: 0 }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTag, { backgroundColor: colors.purple }]}>COMING SOON</Text>
                <Text style={styles.cardTitle}>FLAG GUESSING</Text>
                <Text style={styles.cardSubtitle}>IDENTIFY FLAGS FROM AROUND THE WORLD</Text>
              </View>
              <Text style={{ fontSize: 48 }}>🌍</Text>
            </View>
          </View>
        </Animated.View>

        {/* Custom Topic Card */}
        <Animated.View entering={FadeInDown.delay(225).springify()}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("quiz");
              setScreenState("duel-options");
            }}
            activeOpacity={0.8}
            style={[styles.card, { backgroundColor: colors.white, marginBottom: 0 }]}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTag, { backgroundColor: colors.purple, color: colors.white }]}>CUSTOM</Text>
                <Text style={styles.cardTitle}>CUSTOM TOPIC</Text>
                <Text style={styles.cardSubtitle}>CREATE AND PLAY CUSTOM TRIVIA DUELS</Text>
              </View>
              <Text style={{ fontSize: 48 }}>🎯</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>
      </View>
    </ScrollView>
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
  profileName: {
    color: colors.white,
    fontFamily: "Anton_400Regular",
    fontSize: 20,
  },
  friendsNavBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.white,
    paddingHorizontal: 10,
    paddingVertical: spacing.sm,
    borderRadius: layout.borderRadius.pill,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    gap: 4,
    position: "relative",
  },
  friendsNavText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black,
  },
  friendsBadge: {
    position: "absolute",
    top: -5,
    right: 5,
    backgroundColor: colors.orange,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: colors.black,
  },
  friendsBadgeText: {
    fontFamily: "Anton_400Regular",
    color: colors.white,
    fontSize: 9,
  },
  storiesContainer: {
    marginVertical: spacing.md,
  },
  storiesTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.white + "80",
    letterSpacing: 1.5,
    paddingHorizontal: layout.screenPaddingH,
    marginBottom: spacing.xs,
  },
  storiesScroll: {
    paddingHorizontal: layout.screenPaddingH,
    alignItems: "center",
    gap: 14,
  },
  storyWrapper: {
    alignItems: "center",
    width: 72,
  },
  storyRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 3,
    padding: 2,
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
  storyAvatar: {
    width: "100%",
    height: "100%",
    borderRadius: 28,
    justifyContent: "center",
    alignItems: "center",
  },
  storyText: {
    fontFamily: "Anton_400Regular",
    fontSize: 24,
    color: colors.black,
  },
  storyPencil: {
    position: "absolute",
    bottom: -2,
    right: -2,
    backgroundColor: colors.black,
    borderRadius: 8,
    width: 18,
    height: 18,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: colors.white,
  },
  storyName: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.white,
    marginTop: 4,
    textAlign: "center",
  },
  noPlayersStory: {
    justifyContent: "center",
    height: 64,
    paddingRight: spacing.xl,
  },
  noPlayersStoryText: {
    fontFamily: "Anton_400Regular",
    color: colors.white + "50",
    fontSize: 14,
  },
  title: {
    fontFamily: "Anton_400Regular",
    fontSize: 64,
    lineHeight: 64,
    textAlign: "center",
    textTransform: "uppercase",
  },
  card: {
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    marginBottom: spacing.lg,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    shadowColor: colors.black,
    shadowOffset: { width: 5, height: 5 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  cardTag: {
    backgroundColor: colors.green,
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: layout.borderRadius.pill,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    alignSelf: "flex-start",
    marginBottom: spacing.sm,
    overflow: "hidden",
  },
  cardTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 36,
    color: colors.black,
    marginBottom: spacing.xs,
  },
  cardSubtitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black,
  },
});
