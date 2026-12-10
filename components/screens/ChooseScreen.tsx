import { useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, Image, StyleSheet } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { colors, layout, spacing } from "../../constants/theme";
import type { Profile } from "../../lib/api";
import type { PresenceStatus } from "../../lib/realtime";

export interface OnlineProfileItem {
  id: string;
  name: string;
  avatarColor: string;
  status: PresenceStatus;
  connectedAt?: number;
}

interface ChooseScreenProps {
  visible: boolean;
  name: string;
  avatarColor: string;
  myProfile: Profile | null;
  pendingCount: number;
  onlineProfiles: OnlineProfileItem[];
  setSelectedGame: (game: "math" | "tug" | "quiz" | "flags" | "ttt" | "pong") => void;
  setSelectedUser: (user: OnlineProfileItem) => void;
  setShowUserModal: (val: boolean) => void;
  setScreenState: (screen: "onboarding" | "choose" | "duel-options" | "friends-list" | "leaderboard" | "streak") => void;
  setCameFromGameSelection: (val: boolean) => void;
}

export function ChooseScreen({
  visible,
  name,
  avatarColor,
  myProfile,
  pendingCount,
  onlineProfiles,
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
            onlineProfiles.map((p) => (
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

      {/* Game cards: 2 per row */}
      <View style={{ paddingHorizontal: layout.screenPaddingH }}>
        <View style={styles.gameGrid}>
        {/* Math Duel Card */}
        <Animated.View entering={FadeInDown.delay(150).springify()} style={{ width: "50%", paddingRight: 6 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("math");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={styles.gameTile}
          >
            <View style={[styles.tileAccentCircle, { backgroundColor: colors.green + "45" }]} />
            <View style={[styles.tileAccentCircleBR, { backgroundColor: colors.green + "22" }]} />
            <Text style={styles.tileEmoji}>🧮</Text>
            <View style={styles.tileText}>
              <Text style={[styles.cardTag, { backgroundColor: colors.green, color: colors.black, fontSize: 9, marginBottom: 6 }]}>
                FAST-PACED
              </Text>
              <Text style={styles.tileTitle} numberOfLines={2}>MATH DUEL</Text>
              <Text style={styles.tileSubtitle}>FAST CALCULATIONS</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Tug Of War Card */}
        <Animated.View entering={FadeInDown.delay(175).springify()} style={{ width: "50%", paddingLeft: 6 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("tug");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={styles.gameTile}
          >
            <View style={[styles.tileAccentCircle, { backgroundColor: colors.orange + "45" }]} />
            <View style={[styles.tileAccentCircleBR, { backgroundColor: colors.orange + "22" }]} />
            <Text style={styles.tileEmoji}>🪢</Text>
            <View style={styles.tileText}>
              <Text style={[styles.cardTag, { backgroundColor: colors.orange, color: colors.black, fontSize: 9, marginBottom: 6 }]}>
                RAPID FIRE
              </Text>
              <Text style={styles.tileTitle} numberOfLines={2}>TUG OF WAR</Text>
              <Text style={styles.tileSubtitle}>SOLVE &amp; PULL FASTER</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* AI Quiz Card */}
        <Animated.View entering={FadeInDown.delay(185).springify()} style={{ width: "50%", paddingRight: 6 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("quiz");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={styles.gameTile}
          >
            <View style={[styles.tileAccentCircle, { backgroundColor: colors.blue + "45" }]} />
            <View style={[styles.tileAccentCircleBR, { backgroundColor: colors.blue + "22" }]} />
            <Text style={styles.tileEmoji}>🧠</Text>
            <View style={styles.tileText}>
              <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
                <Text style={[styles.cardTag, { backgroundColor: colors.blue, color: colors.black, fontSize: 8, marginBottom: 0 }]}>
                  AI POWERED
                </Text>
                <TouchableOpacity
                  onPress={(e) => {
                    e.stopPropagation();
                    setShowBetaWarning(!showBetaWarning);
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.cardTag, { backgroundColor: colors.yellow, color: colors.black, fontSize: 8, marginBottom: 0 }]}>
                    BETA
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.tileTitle} numberOfLines={2}>AI QUIZ</Text>
              <Text style={styles.tileSubtitle}>CUSTOM AI TOPICS</Text>
              {showBetaWarning && (
                <Text style={styles.tileBetaWarning}>
                  ⚠️ EXPERIMENTAL: MAY HAVE BUGS
                </Text>
              )}
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Flag Guessing Card */}
        <Animated.View entering={FadeInDown.delay(200).springify()} style={{ width: "50%", paddingLeft: 6 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("flags");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={styles.gameTile}
          >
            <View style={[styles.tileAccentCircle, { backgroundColor: colors.yellow + "55" }]} />
            <View style={[styles.tileAccentCircleBR, { backgroundColor: colors.yellow + "26" }]} />
            <Text style={styles.tileEmoji}>🌍</Text>
            <View style={styles.tileText}>
              <Text style={[styles.cardTag, { backgroundColor: colors.yellow, color: colors.black, fontSize: 9, marginBottom: 6 }]}>
                GEOGRAPHY
              </Text>
              <Text style={styles.tileTitle} numberOfLines={2}>FLAG GUESSING</Text>
              <Text style={styles.tileSubtitle}>GUESS THE COUNTRY</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Tic Tac Toe Card */}
        <Animated.View entering={FadeInDown.delay(205).springify()} style={{ width: "50%", paddingRight: 6 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("ttt");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={styles.gameTile}
          >
            <View style={[styles.tileAccentCircle, { backgroundColor: colors.purple + "45" }]} />
            <View style={[styles.tileAccentCircleBR, { backgroundColor: colors.purple + "22" }]} />
            <Text style={[styles.tileEmoji, { fontSize: 32 }]}>❌⭕</Text>
            <View style={styles.tileText}>
              <Text style={[styles.cardTag, { backgroundColor: colors.purple, color: colors.black, fontSize: 9, marginBottom: 6 }]}>
                STRATEGY
              </Text>
              <Text style={styles.tileTitle} numberOfLines={2}>TIC TAC TOE</Text>
              <Text style={styles.tileSubtitle}>THREE IN A ROW</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Pong Duel Card */}
        <Animated.View entering={FadeInDown.delay(210).springify()} style={{ width: "50%", paddingLeft: 6 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("pong");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={styles.gameTile}
          >
            <View style={[styles.tileAccentCircle, { backgroundColor: colors.orange + "45" }]} />
            <View style={[styles.tileAccentCircleBR, { backgroundColor: colors.orange + "22" }]} />
            <Text style={styles.tileEmoji}>🏓</Text>
            <View style={styles.tileText}>
              <Text style={[styles.cardTag, { backgroundColor: colors.orange, color: colors.black, fontSize: 9, marginBottom: 6 }]}>
                REFLEX
              </Text>
              <Text style={styles.tileTitle} numberOfLines={2}>PONG DUEL</Text>
              <Text style={styles.tileSubtitle}>AIR HOCKEY · FIRST TO 7</Text>
            </View>
          </TouchableOpacity>
        </Animated.View>
        </View>

        {/* Custom Topic Card (full-width strip below the grid) */}
        <Animated.View entering={FadeInDown.delay(225).springify()} style={{ marginTop: 12 }}>
          <TouchableOpacity
            onPress={() => {
              setSelectedGame("quiz");
              setScreenState("duel-options");
            }}
            activeOpacity={0.85}
            style={[styles.card, { backgroundColor: colors.white, marginBottom: 0, padding: spacing.md }]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
              <View style={[styles.tileEmojiBadge, { backgroundColor: colors.purple, width: 52, height: 52, borderRadius: 26, marginBottom: 0 }]}>
                <Text style={{ fontSize: 26 }}>🎯</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { fontSize: 22, marginBottom: 0 }]}>CUSTOM TOPIC</Text>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 12, color: colors.black + "70" }}>
                  CREATE YOUR OWN TRIVIA DUEL
                </Text>
              </View>
              <Text style={[styles.cardTag, { backgroundColor: colors.purple, color: colors.black, fontSize: 10, marginBottom: 0 }]}>
                CUSTOM
              </Text>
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
  gameGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    // Fixed 12px horizontal gutter (via 6px padding on each tile wrapper)
    // matching the 12px row gap, so spacing is uniform at any screen width.
    rowGap: 12,
  },
  gameTile: {
    backgroundColor: colors.white,
    borderRadius: layout.borderRadius.xl,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    height: 150,
    flexDirection: "row",
    overflow: "hidden",
    shadowColor: colors.black,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  tileAccentCircle: {
    position: "absolute",
    width: 132,
    height: 132,
    borderRadius: 66,
    left: -36,
    top: -28,
  },
  tileAccentCircleBR: {
    position: "absolute",
    width: 104,
    height: 104,
    borderRadius: 52,
    right: -38,
    bottom: -38,
  },
  tileEmoji: {
    position: "absolute",
    left: 2,
    bottom: 8,
    fontSize: 58,
    transform: [{ rotate: "-6deg" }],
  },
  tileText: {
    flex: 1,
    marginLeft: "46%",
    justifyContent: "center",
    paddingVertical: spacing.sm,
    paddingRight: spacing.xs,
  },
  tileEmojiBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2.5,
    borderColor: colors.black,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  tileTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 18,
    lineHeight: 21,
    color: colors.black,
    marginBottom: 4,
  },
  tileSubtitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 0.5,
    color: colors.black + "70",
  },
  tileBetaWarning: {
    fontFamily: "Anton_400Regular",
    fontSize: 9,
    color: colors.wrong,
    marginTop: spacing.xs,
  },
});
