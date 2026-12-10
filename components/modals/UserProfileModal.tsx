import { useEffect, useState } from "react";
import { View, Text, Modal, StyleSheet } from "react-native";
import { colors, layout, spacing , overlay } from "../../constants/theme";
import { getProfileById, type Profile } from "../../lib/api";
import type { PresenceStatus } from "../../lib/realtime";
import { CTAButton } from "../ui/Button";

export interface UserProfileModalUser {
  id: string;
  name: string;
  avatarColor: string;
  wins?: number;
  losses?: number;
  status?: PresenceStatus | "offline";
}

interface UserProfileModalProps {
  visible: boolean;
  selectedUser: UserProfileModalUser | null;
  profileId: string;
  getFriendship: (userId: string) => { id: string; status: string; type: string } | null;
  handleFriendAction: (targetUser: UserProfileModalUser) => void;
  handleDeclineFriendRequest: (targetUser: UserProfileModalUser) => void;
  handleChallengeUser: (targetUser: UserProfileModalUser) => void;
  onClose: () => void;
}

export function UserProfileModal({
  visible,
  selectedUser,
  profileId,
  getFriendship,
  handleFriendAction,
  handleDeclineFriendRequest,
  handleChallengeUser,
  onClose,
}: UserProfileModalProps) {
  // Fresh stats fetched on open: presence rosters carry no wins/losses and
  // list entries (friends/leaderboard/search) can be stale from before the
  // player's last match, which made this modal show a permanent 0W/0L.
  const selectedUserId = selectedUser?.id;
  const [freshProfile, setFreshProfile] = useState<Profile | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  useEffect(() => {
    if (!visible || !selectedUserId) return;
    let cancelled = false;
    setFreshProfile(null);
    setStatsLoading(true);
    getProfileById(selectedUserId)
      .then((profile) => {
        if (!cancelled) setFreshProfile(profile);
      })
      .catch(() => {
        if (!cancelled) setFreshProfile(null);
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, selectedUserId]);

  if (!visible || !selectedUser) return null;

  const avatarColorHex =
    (colors[selectedUser.avatarColor as keyof typeof colors] as string | undefined) ??
    colors.purple;
  const displayName = freshProfile?.name ?? selectedUser.name;
  const wins = freshProfile?.wins ?? selectedUser.wins;
  const losses = freshProfile?.losses ?? selectedUser.losses;
  const streakCount = freshProfile?.streakCount ?? 0;
  const totalGames = (wins ?? 0) + (losses ?? 0);
  const winRate =
    totalGames > 0 && wins !== undefined ? Math.round((wins / totalGames) * 100) : null;

  const formatStat = (value: number | undefined) =>
    value !== undefined ? String(value) : statsLoading ? "…" : "—";

  const getStatusColor = (status?: string) => {
    switch (status) {
      case "in-game":
        return colors.orange;
      case "in-lobby":
        return colors.yellow;
      case "offline":
        return colors.white + "80";
      default:
        return colors.green;
    }
  };

  const getStatusLabel = (status?: string) => {
    switch (status) {
      case "in-game":
        return "IN GAME";
      case "in-lobby":
        return "IN LOBBY";
      case "offline":
        return "OFFLINE";
      default:
        return "READY";
    }
  };

  const statusColor = getStatusColor(selectedUser.status);
  const statusBg = selectedUser.status === "offline" ? colors.offwhite : statusColor;

  const challengeHint =
    selectedUser.status === "in-game"
      ? "This player is currently in a duel"
      : selectedUser.status === "in-lobby"
        ? "This player is in a lobby right now"
        : selectedUser.status === "offline"
          ? "This player is offline"
          : null;

  return (
    <Modal
      visible={true}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.userModalContainer}>
        <View style={styles.userModalCard}>
          {/* Corner bubbles matching the home tiles */}
          <View style={[styles.bubbleTL, { backgroundColor: avatarColorHex + "45" }]} />
          <View style={[styles.bubbleBR, { backgroundColor: avatarColorHex + "22" }]} />

          {/* Avatar */}
          <View style={[styles.userModalAvatar, { backgroundColor: avatarColorHex }]}>
            <Text style={styles.userModalAvatarText}>
              {displayName.charAt(0).toUpperCase()}
            </Text>
          </View>

          <Text
            style={styles.userModalName}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.65}
          >
            {displayName}
          </Text>

          {/* Status pill */}
          <View style={[styles.userStatusTag, { backgroundColor: statusBg }]}>
            <View style={[styles.userStatusDot, { backgroundColor: statusColor }]} />
            <Text style={styles.userStatusText}>{getStatusLabel(selectedUser.status)}</Text>
          </View>

          {/* Stats: two mini-cards */}
          <View style={styles.statsRow}>
            <View style={[styles.statCard, { backgroundColor: colors.green }]}>
              <Text style={styles.statLabel}>WINS 🏆</Text>
              <Text style={styles.statValue}>{formatStat(wins)}</Text>
            </View>
            <View style={[styles.statCard, { backgroundColor: colors.offwhite }]}>
              <Text style={[styles.statLabel, { color: colors.black + "80" }]}>LOSSES 💀</Text>
              <Text style={styles.statValue}>{formatStat(losses)}</Text>
            </View>
          </View>

          {totalGames > 0 && winRate !== null && (
            <Text style={styles.statsSummary}>
              {totalGames} {totalGames === 1 ? "GAME" : "GAMES"} · {winRate}% WIN RATE
              {streakCount > 0 ? ` · 🔥 ${streakCount}-DAY STREAK` : ""}
            </Text>
          )}

          {/* Action Rows */}
          <View style={{ width: "100%", gap: spacing.sm, marginTop: spacing.md }}>
            {selectedUser.id === profileId ? (
              <View style={styles.selfBanner}>
                <Text style={styles.selfBannerText}>🛡️ This is your profile!</Text>
              </View>
            ) : (
              <>
                {/* Challenge Button (only available if user is idle) */}
                <CTAButton
                  label="⚔️ CHALLENGE DUEL"
                  color="green"
                  disabled={selectedUser.status !== "idle"}
                  onPress={() => handleChallengeUser(selectedUser)}
                />
                {challengeHint && <Text style={styles.challengeHint}>{challengeHint}</Text>}

                {/* Friend actions */}
                {(() => {
                  const friendState = getFriendship(selectedUser.id);
                  if (!friendState) {
                    return (
                      <CTAButton
                        label="➕ ADD FRIEND"
                        color="purple"
                        onPress={() => handleFriendAction(selectedUser)}
                      />
                    );
                  }
                  if (friendState.status === "pending") {
                    if (friendState.type === "sent") {
                      return (
                        <CTAButton
                          label="⏳ REQUEST SENT (CANCEL)"
                          color="orange"
                          variant="outline"
                          onPress={() => handleFriendAction(selectedUser)}
                        />
                      );
                    } else {
                      return (
                        <>
                          <CTAButton
                            label="✅ ACCEPT REQUEST"
                            color="purple"
                            onPress={() => handleFriendAction(selectedUser)}
                          />
                          <CTAButton
                            label="❌ DECLINE REQUEST"
                            color="wrong"
                            variant="outline"
                            onPress={() => handleDeclineFriendRequest(selectedUser)}
                          />
                        </>
                      );
                    }
                  }
                  return (
                    <CTAButton
                      label="👥 REMOVE FRIEND"
                      color="wrong"
                      variant="outline"
                      onPress={() => handleFriendAction(selectedUser)}
                    />
                  );
                })()}
              </>
            )}

            <CTAButton
              label="CLOSE"
              color="black"
              variant="outline"
              onPress={onClose}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  userModalContainer: {
    flex: 1,
    backgroundColor: overlay(0.7),
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.md,
  },
  userModalCard: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
    width: "100%",
    maxWidth: 480,
    alignItems: "center",
    overflow: "hidden",
    shadowColor: colors.black,
    shadowOffset: { width: 6, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  bubbleTL: {
    position: "absolute",
    width: 150,
    height: 150,
    borderRadius: 75,
    left: -50,
    top: -50,
  },
  bubbleBR: {
    position: "absolute",
    width: 120,
    height: 120,
    borderRadius: 60,
    right: -44,
    bottom: -44,
  },
  userModalAvatar: {
    width: 92,
    height: 92,
    borderRadius: 46,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: spacing.md,
    shadowColor: colors.black,
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  userModalAvatarText: {
    fontFamily: "Anton_400Regular",
    fontSize: 42,
    color: colors.black,
  },
  userModalName: {
    fontFamily: "Anton_400Regular",
    fontSize: 27,
    color: colors.black,
    textAlign: "center",
    textTransform: "uppercase",
    marginBottom: spacing.sm,
  },
  userStatusTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    marginBottom: spacing.lg,
    shadowColor: colors.black,
    shadowOffset: { width: 2, height: 2 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 2,
  },
  userStatusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.black,
  },
  userStatusText: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    letterSpacing: 1.5,
    color: colors.black,
  },
  statsRow: {
    flexDirection: "row",
    gap: spacing.sm,
    width: "100%",
  },
  statCard: {
    flex: 1,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    shadowColor: colors.black,
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  statLabel: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black,
    letterSpacing: 0.5,
  },
  statValue: {
    fontFamily: "Anton_400Regular",
    fontSize: 28,
    color: colors.black,
  },
  statsSummary: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    color: colors.black + "70",
    textAlign: "center",
    marginTop: spacing.sm,
  },
  selfBanner: {
    backgroundColor: colors.green + "15",
    borderWidth: 2,
    borderColor: colors.green,
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.xs,
  },
  selfBannerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.green,
    textAlign: "center",
    textTransform: "uppercase",
  },
  challengeHint: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    letterSpacing: 0.5,
    color: colors.black + "60",
    textAlign: "center",
  },
});
