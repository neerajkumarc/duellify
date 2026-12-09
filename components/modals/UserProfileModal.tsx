import { View, Text, Modal, StyleSheet } from "react-native";
import { colors, layout, spacing } from "../../constants/theme";
import type { PresenceStatus } from "../../lib/realtime";
import { CTAButton } from "../Button";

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
  if (!visible || !selectedUser) return null;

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
        return "⚔️ IN GAME";
      case "in-lobby":
        return "⏳ IN LOBBY";
      case "offline":
        return "⚫ OFFLINE";
      default:
        return "🟢 READY";
    }
  };

  return (
    <Modal
      visible={true}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.userModalContainer}>
        <View style={styles.userModalCard}>
          {/* Side-by-side Avatar and Stats Card */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", width: "100%", gap: spacing.md, marginBottom: spacing.md }}>
            {/* Left Column: Avatar, Name & Status */}
            <View style={{ flex: 1, alignItems: "center" }}>
              {/* Avatar circle */}
              <View style={[
                styles.userModalAvatar,
                {
                  width: 72,
                  height: 72,
                  borderRadius: 36,
                  backgroundColor: colors[selectedUser.avatarColor as keyof typeof colors] || colors.purple,
                  marginBottom: spacing.sm
                }
              ]}>
                <Text style={[styles.userModalAvatarText, { fontSize: 32 }]}>
                  {selectedUser.name.charAt(0).toUpperCase()}
                </Text>
              </View>

              <Text style={[styles.userModalName, { fontSize: 20, textAlign: "center", marginBottom: spacing.xs }]} numberOfLines={1}>
                {selectedUser.name}
              </Text>

              {/* Status ring tag */}
              <View style={[styles.userStatusTag, { borderColor: getStatusColor(selectedUser.status), marginBottom: 0, paddingHorizontal: spacing.sm }]}>
                <Text style={[styles.userStatusText, { color: getStatusColor(selectedUser.status) }]}>
                  {getStatusLabel(selectedUser.status)}
                </Text>
              </View>
            </View>

            {/* Right Column: Stats Group */}
            <View style={{ flex: 1.2, gap: spacing.sm, justifyContent: "center", alignSelf: "stretch" }}>
              {/* Wins Stat Badge */}
              <View style={{
                backgroundColor: colors.green,
                borderWidth: 2,
                borderColor: colors.black,
                borderRadius: layout.borderRadius.md,
                paddingVertical: spacing.sm - 2,
                paddingHorizontal: spacing.md,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                shadowColor: colors.black,
                shadowOffset: { width: 3, height: 3 },
                shadowOpacity: 1,
                shadowRadius: 0,
                elevation: 2,
              }}>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black }}>WINS 🏆</Text>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black }}>{selectedUser.wins || 0}</Text>
              </View>

              {/* Losses Stat Badge */}
              <View style={{
                backgroundColor: colors.offwhite,
                borderWidth: 2,
                borderColor: colors.black,
                borderRadius: layout.borderRadius.md,
                paddingVertical: spacing.sm - 2,
                paddingHorizontal: spacing.md,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                shadowColor: colors.black,
                shadowOffset: { width: 3, height: 3 },
                shadowOpacity: 1,
                shadowRadius: 0,
                elevation: 2,
              }}>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black + "80" }}>LOSSES 💀</Text>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black }}>{selectedUser.losses || 0}</Text>
              </View>
            </View>
          </View>

          {/* Action Rows */}
          <View style={{ width: "100%", gap: spacing.sm, marginTop: spacing.md }}>
            {selectedUser.id === profileId ? (
              <View style={{
                backgroundColor: colors.green + "15",
                borderWidth: 2,
                borderColor: colors.green,
                borderRadius: layout.borderRadius.md,
                padding: spacing.md,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: spacing.xs,
              }}>
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.green, textAlign: "center", textTransform: "uppercase" }}>
                  🛡️ This is your profile!
                </Text>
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
    backgroundColor: "rgba(10, 10, 10, 0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
  },
  userModalCard: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    width: "100%",
    maxWidth: 340,
    alignItems: "center",
    shadowColor: colors.black,
    shadowOffset: { width: 6, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  userModalAvatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: spacing.sm,
  },
  userModalAvatarText: {
    fontFamily: "Anton_400Regular",
    color: colors.black,
  },
  userModalName: {
    fontFamily: "Anton_400Regular",
    fontSize: 24,
    color: colors.black,
    textTransform: "uppercase",
  },
  userStatusTag: {
    borderWidth: 1.5,
    borderRadius: layout.borderRadius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 2,
    alignSelf: "center",
    marginBottom: spacing.sm,
    backgroundColor: colors.black,
  },
  userStatusText: {
    fontFamily: "Anton_400Regular",
    fontSize: 10,
    letterSpacing: 0.5,
  },
});
