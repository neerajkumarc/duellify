import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { colors, layout, spacing } from "../../constants/theme";
import { BackButton } from "../ui/BackButton";
import { Avatar } from "../ui/Avatar";
import type { Profile } from "../../lib/api";
import type { GameType } from "../../shared/protocol";

const MODE_TABS: { value: GameType | null; label: string }[] = [
  { value: null, label: "ALL" },
  { value: "math", label: "MATH" },
  { value: "tug", label: "TUG" },
  { value: "quiz", label: "QUIZ" },
  { value: "flags", label: "FLAGS" },
  { value: "ttt", label: "TIC TAC" },
  { value: "sudoku", label: "SUDOKU" },
];

interface LeaderboardScreenProps {
  visible: boolean;
  entries: Profile[];
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  gameType: GameType | null;
  onGameTypeChange: (next: GameType | null) => void;
  profileId: string;
  myProfile: Profile | null;
  onOpenProfile: (userId: string) => void;
  handleChallengeUser: (targetUser: Profile) => void;
  setScreenState: (screen: "onboarding" | "choose" | "duel-options" | "friends-list" | "leaderboard" | "streak") => void;
}

export function LeaderboardScreen({
  visible,
  entries,
  hasMore,
  isLoading,
  isLoadingMore,
  onLoadMore,
  gameType,
  onGameTypeChange,
  profileId,
  myProfile,
  onOpenProfile,
  handleChallengeUser,
  setScreenState,
}: LeaderboardScreenProps) {
  if (!visible) return null;

  return (
    <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
      {/* Back Button */}
      <BackButton
        onPress={() => setScreenState("choose")}
        style={{ marginBottom: spacing.md }}
      />

      {/* Title */}
      <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.md }}>
        <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
          GLOBAL
        </Text>
        <Text style={[styles.title, { color: colors.yellow, fontSize: 48, lineHeight: 48 }]}>
          RANKINGS 🏆
        </Text>
      </Animated.View>

      {/* Mode tabs: ALL is the lifetime wins board, the rest are Elo boards */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginBottom: spacing.sm }}>
        {MODE_TABS.map((tab) => {
          const active = tab.value === gameType;
          return (
            <TouchableOpacity
              key={tab.label}
              onPress={() => onGameTypeChange(tab.value)}
              activeOpacity={0.8}
              style={{
                paddingHorizontal: spacing.sm,
                paddingVertical: 4,
                borderRadius: layout.borderRadius.pill,
                borderWidth: 2,
                borderColor: active ? colors.yellow : colors.white + "40",
                backgroundColor: active ? colors.yellow : "transparent",
              }}
            >
              <Text
                style={{
                  fontFamily: "Anton_400Regular",
                  fontSize: 12,
                  color: active ? colors.black : colors.white,
                }}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Leaderboard ScrollView List */}
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bgBlack }}
        contentContainerStyle={{ paddingBottom: spacing.xl }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={400}
        onScroll={({ nativeEvent }) => {
          const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
          const paddingToBottom = 100;
          const isCloseToBottom = layoutMeasurement.height + contentOffset.y >= contentSize.height - paddingToBottom;
          if (isCloseToBottom && hasMore && !isLoadingMore && !isLoading) {
            onLoadMore();
          }
        }}
      >
        {(() => {
          if (isLoading && entries.length === 0) {
            return (
              <View style={[styles.emptyFriendsCard, { marginTop: spacing.xl }]}>
                <ActivityIndicator size="small" color={colors.yellow} style={{ marginBottom: spacing.sm }} />
                <Text style={styles.emptyFriendsText}>LOADING LEADERBOARD... ⏳</Text>
              </View>
            );
          }

          // Build our list of players
          const playersList = [...entries];
          const isMeInList = playersList.some((p) => p.id === profileId);
          if (!hasMore && myProfile && !isMeInList) {
            playersList.push(myProfile);
          }

          if (playersList.length === 0) {
            return (
              <View style={[styles.emptyFriendsCard, { marginTop: spacing.xl }]}>
                <Text style={styles.emptyFriendsText}>NO ACTIVE PLAYERS 🛡️</Text>
              </View>
            );
          }

          return (
            <View style={{ gap: spacing.sm }}>
              {playersList.map((player, index) => {
                const isMe = player.id === profileId;
                const rank = index + 1;

                // Podium Emojis/Badges
                let rankBadge = `#${rank}`;
                let isTopThree = false;

                if (rank === 1) {
                  rankBadge = "🥇";
                  isTopThree = true;
                } else if (rank === 2) {
                  rankBadge = "🥈";
                  isTopThree = true;
                } else if (rank === 3) {
                  rankBadge = "🥉";
                  isTopThree = true;
                }

                // Calculate Win Rate
                const totalMatches = (player.wins || 0) + (player.losses || 0);
                const winRate = totalMatches > 0
                  ? Math.round(((player.wins || 0) / totalMatches) * 100)
                  : 0;

                return (
                  <TouchableOpacity
                    key={player.id}
                    onPress={() => onOpenProfile(player.id)}
                    activeOpacity={0.8}
                    style={[
                      styles.friendCard,
                      {
                        backgroundColor: colors.white,
                        borderColor: isMe ? colors.green : colors.black,
                        borderWidth: isMe ? 4 : layout.cardBorderWidth,
                        shadowColor: isMe ? colors.green : colors.black,
                      }
                    ]}
                  >
                    {/* Rank Badge */}
                    <View style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      backgroundColor: isTopThree ? colors.offwhite : colors.black,
                      borderWidth: 2,
                      borderColor: colors.black,
                      justifyContent: "center",
                      alignItems: "center",
                      marginRight: spacing.xs,
                    }}>
                      <Text style={{
                        fontFamily: "Anton_400Regular",
                        fontSize: isTopThree ? 24 : 14,
                        color: isTopThree ? colors.black : colors.white,
                      }}>
                        {rankBadge}
                      </Text>
                    </View>

                    {/* Player Avatar */}
                    <Avatar name={player.name} colorKey={player.avatarColor} fallbackColor="purple" />

                    {/* Player Name and Stats */}
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={[styles.friendName, { color: colors.black }]} numberOfLines={1}>
                          {player.name}
                        </Text>
                        {isMe && (
                          <View style={[styles.youBadge, { backgroundColor: colors.green }]}>
                            <Text style={[styles.youBadgeText, { color: colors.black }]}>YOU</Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.friendStatusText, { color: colors.black + "80" }]}>
                        {player.rating !== undefined
                          ? `⚡ ${player.rating} RATING`
                          : `${player.wins || 0} WINS - ${player.losses || 0} LOSSES ${totalMatches > 0 ? `(${winRate}% WR)` : ""}`}
                      </Text>
                    </View>

                    {/* Quick Challenge Action (if not me) */}
                    {!isMe && (
                      <TouchableOpacity
                        onPress={() => handleChallengeUser(player)}
                        style={[styles.friendCardBtnChallenge, { backgroundColor: colors.orange }]}
                      >
                        <Text style={styles.friendChallengeBtnText}>⚔️ DUEL</Text>
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                );
              })}

              {/* Infinite Scroll Footer */}
              {hasMore ? (
                <TouchableOpacity
                  onPress={onLoadMore}
                  disabled={isLoadingMore}
                  activeOpacity={0.7}
                  style={{ paddingVertical: spacing.md, alignItems: "center" }}
                >
                  <ActivityIndicator size="small" color={colors.yellow} />
                  <Text style={{ fontFamily: "Anton_400Regular", color: colors.white + "60", fontSize: 12, marginTop: spacing.xs }}>
                    {isLoadingMore ? "LOADING MORE..." : "SCROLL FOR MORE 🏆"}
                  </Text>
                </TouchableOpacity>
              ) : (
                <View style={{ paddingVertical: spacing.md, alignItems: "center" }}>
                  <Text style={{ fontFamily: "Anton_400Regular", color: colors.white + "40", fontSize: 12 }}>
                    END OF LEADERBOARD 🛡️
                  </Text>
                </View>
              )}
            </View>
          );
        })()}
      </ScrollView>
    </View>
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
  friendCard: {
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    gap: 12,
    marginBottom: spacing.xs,
    shadowColor: colors.black,
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  friendName: {
    fontFamily: "Anton_400Regular",
    fontSize: 20,
    color: colors.black,
  },
  friendStatusText: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.black + "80",
  },
  friendCardBtnChallenge: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: layout.borderRadius.pill,
    borderWidth: 2,
    borderColor: colors.black,
  },
  friendChallengeBtnText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.white,
  },
  emptyFriendsCard: {
    backgroundColor: colors.black,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.white + "20",
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyFriendsText: {
    fontFamily: "Anton_400Regular",
    color: colors.white,
    fontSize: 20,
    marginBottom: spacing.xs,
  },
  youBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  youBadgeText: {
    fontFamily: "Anton_400Regular",
    fontSize: 9,
  },
});
