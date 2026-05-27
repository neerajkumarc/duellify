import { View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { colors, layout, spacing } from "../../constants/theme";

interface FriendsListScreenProps {
  visible: boolean;
  cameFromGameSelection: boolean;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  debouncedSearchQuery: string;
  searchResults: any[];
  getFriendship: (userId: string) => { id: string; status: string; type: string } | null;
  handleFriendAction: (targetUser: any) => void;
  handleDeclineFriendRequest: (targetUser: any) => void;
  handleChallengeUser: (targetUser: any) => void;
  setSelectedUser: (user: any) => void;
  setShowUserModal: (val: boolean) => void;
  setScreenState: any;
  sentFriendships: any[];
  receivedFriendships: any[];
}

export function FriendsListScreen({
  visible,
  cameFromGameSelection,
  searchQuery,
  setSearchQuery,
  debouncedSearchQuery,
  searchResults,
  getFriendship,
  handleFriendAction,
  handleDeclineFriendRequest,
  handleChallengeUser,
  setSelectedUser,
  setShowUserModal,
  setScreenState,
  sentFriendships,
  receivedFriendships,
}: FriendsListScreenProps) {
  if (!visible) return null;

  return (
    <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
      <TouchableOpacity
        onPress={() => {
          if (cameFromGameSelection) {
            setScreenState("duel-options");
          } else {
            setScreenState("choose");
          }
        }}
        style={[styles.backButton, { marginBottom: spacing.md }]}
      >
        <Text style={styles.backButtonText}>← BACK</Text>
      </TouchableOpacity>

      <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.md }}>
        <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
          YOUR
        </Text>
        <Text style={[styles.title, { color: colors.green, fontSize: 48, lineHeight: 48 }]}>
          FRIENDS 👥
        </Text>
      </Animated.View>

      {/* Search Bar Container */}
      <View style={styles.searchSection}>
        <Text style={styles.sectionHeader}>SEARCH PLAYERS</Text>
        <View style={styles.searchRow}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="ENTER PLAYER NAME..."
            placeholderTextColor={colors.white + "60"}
            style={styles.searchInput}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchQuery("")}
              style={styles.clearSearchBtn}
            >
              <Ionicons name="close" size={20} color={colors.black} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView style={{ flex: 1, backgroundColor: colors.bgBlack }} contentContainerStyle={{ paddingBottom: spacing.xl }}>
        {/* Search Results */}
        {debouncedSearchQuery.trim().length > 0 && (
          <View style={{ marginBottom: spacing.lg }}>
            <Text style={styles.sectionHeader}>SEARCH RESULTS ({searchResults.length})</Text>
            {searchResults.length === 0 ? (
              <View style={styles.emptyFriendsCard}>
                <Text style={styles.emptyFriendsText}>NO PLAYERS FOUND 🔍</Text>
                <Text style={styles.emptyFriendsSubtext}>
                  Try searching with another name or check spelling.
                </Text>
              </View>
            ) : (
              <View style={{ gap: spacing.sm }}>
                {searchResults.map((user: any) => {
                  const friendState = getFriendship(user.id);
                  return (
                    <View key={user.id} style={[styles.friendCard, { backgroundColor: colors.white }]}>
                      <View style={[styles.friendAvatar, { backgroundColor: colors[user.avatarColor as keyof typeof colors] || colors.green }]}>
                        <Text style={styles.friendAvatarText}>{user.name.charAt(0).toUpperCase()}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.friendName, { color: colors.black }]}>{user.name}</Text>
                        <Text style={[styles.friendStatusText, { color: colors.black + "80" }]}>
                          WINS: {user.wins || 0} | LOSSES: {user.losses || 0}
                        </Text>
                      </View>
                      {/* Friendship actions button state */}
                      {(() => {
                        if (!friendState) {
                          return (
                            <TouchableOpacity
                              onPress={() => handleFriendAction(user)}
                              style={[styles.friendCardBtnChallenge, { backgroundColor: colors.green }]}
                            >
                              <Text style={styles.friendChallengeBtnText}>➕ ADD</Text>
                            </TouchableOpacity>
                          );
                        }
                        if (friendState.status === "pending") {
                          if (friendState.type === "sent") {
                            return (
                              <TouchableOpacity
                                onPress={() => handleFriendAction(user)}
                                style={[styles.friendCardBtnChallenge, { backgroundColor: colors.orange }]}
                              >
                                <Text style={[styles.friendChallengeBtnText, { color: colors.white }]}>⏳ CANCEL</Text>
                              </TouchableOpacity>
                            );
                          } else {
                            return (
                              <View style={{ flexDirection: "row", gap: 6 }}>
                                <TouchableOpacity
                                  onPress={() => handleFriendAction(user)}
                                  style={styles.friendCardBtnAccept}
                                >
                                  <Ionicons name="checkmark" size={18} color={colors.white} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                  onPress={() => handleDeclineFriendRequest(user)}
                                  style={styles.friendCardBtnDecline}
                                >
                                  <Ionicons name="close" size={18} color={colors.white} />
                                </TouchableOpacity>
                              </View>
                            );
                          }
                        }
                        // Accepted (already friends)
                        return (
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Text style={{ fontFamily: "Anton_400Regular", color: colors.green, fontSize: 14 }}>👥 FRIENDS</Text>
                            <TouchableOpacity
                              onPress={() => handleFriendAction(user)}
                              style={[styles.friendCardBtnDecline, { padding: 6 }]}
                            >
                              <Ionicons name="trash-outline" size={14} color={colors.white} />
                            </TouchableOpacity>
                          </View>
                        );
                      })()}
                    </View>
                  );
                })}
              </View>
            )}
            {/* Horizontal Divider */}
            <View style={{ height: 2, backgroundColor: colors.white + "20", marginVertical: spacing.lg }} />
          </View>
        )}

        {/* Pending Requests */}
        {(() => {
          const pendingRequests = receivedFriendships.filter((f: any) => f.status === "pending");
          if (pendingRequests.length === 0) return null;
          return (
            <View style={{ marginBottom: spacing.lg }}>
              <Text style={styles.sectionHeader}>PENDING REQUESTS ({pendingRequests.length})</Text>
              <View style={{ gap: spacing.sm }}>
                {pendingRequests.map((req: any) => (
                  <View key={req.id} style={[styles.friendCard, { backgroundColor: colors.purple }]}>
                    <View style={styles.friendAvatar}>
                      <Text style={styles.friendAvatarText}>
                        {req.sender?.name?.charAt(0).toUpperCase() || "?"}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.friendName}>{req.sender?.name || "Player"}</Text>
                      <Text style={styles.friendStatusText}>Sent you a friend request!</Text>
                    </View>
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <TouchableOpacity
                        onPress={() => handleFriendAction(req.sender)}
                        style={styles.friendCardBtnAccept}
                      >
                        <Ionicons name="checkmark" size={18} color={colors.white} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeclineFriendRequest(req.sender)}
                        style={styles.friendCardBtnDecline}
                      >
                        <Ionicons name="close" size={18} color={colors.white} />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          );
        })()}

        {/* Friends list */}
        {(() => {
          const friends: any[] = [];
          sentFriendships.forEach((f: any) => {
            if (f.status === "accepted" && f.receiver) friends.push(f.receiver);
          });
          receivedFriendships.forEach((f: any) => {
            if (f.status === "accepted" && f.sender) friends.push(f.sender);
          });

          return (
            <View>
              <Text style={styles.sectionHeader}>ALL FRIENDS ({friends.length})</Text>
              {friends.length === 0 ? (
                <View style={styles.emptyFriendsCard}>
                  <Text style={styles.emptyFriendsText}>NO FRIENDS ADDED YET 👤</Text>
                  <Text style={styles.emptyFriendsSubtext}>
                    Tap online players on the main screen to send friend requests!
                  </Text>
                </View>
              ) : (
                <View style={{ gap: spacing.sm }}>
                  {friends.map((friend: any) => (
                    <TouchableOpacity
                      key={friend.id}
                      onPress={() => {
                        setSelectedUser(friend);
                        setShowUserModal(true);
                      }}
                      activeOpacity={0.8}
                      style={[styles.friendCard, { backgroundColor: colors.white }]}
                    >
                      <View style={[styles.friendAvatar, { backgroundColor: colors[friend.avatarColor as keyof typeof colors] || colors.green }]}>
                        <Text style={styles.friendAvatarText}>{friend.name.charAt(0).toUpperCase()}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.friendName, { color: colors.black }]}>{friend.name}</Text>
                        <Text style={[styles.friendStatusText, { color: colors.black + "80" }]}>
                          WINS: {friend.wins || 0} | LOSSES: {friend.losses || 0}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => handleChallengeUser(friend)}
                        style={[styles.friendCardBtnChallenge, { backgroundColor: colors.green }]}
                      >
                        <Text style={styles.friendChallengeBtnText}>⚔️ DUEL</Text>
                      </TouchableOpacity>
                    </TouchableOpacity>
                  ))}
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
  searchSection: {
    marginBottom: spacing.md,
    width: "100%",
  },
  sectionHeader: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.white + "80",
    marginBottom: spacing.xs,
    letterSpacing: 1.5,
  },
  searchRow: {
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "center",
  },
  searchInput: {
    flex: 1,
    backgroundColor: colors.black,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.white,
    borderRadius: layout.borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 18,
    fontFamily: "Anton_400Regular",
    color: colors.white,
    textTransform: "uppercase",
  },
  clearSearchBtn: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
    width: 36,
    height: 36,
    justifyContent: "center",
    alignItems: "center",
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
  friendAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.green,
    borderWidth: 2,
    borderColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
  },
  friendAvatarText: {
    fontFamily: "Anton_400Regular",
    fontSize: 24,
    color: colors.black,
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
  friendCardBtnAccept: {
    backgroundColor: colors.green,
    padding: spacing.sm,
    borderRadius: layout.borderRadius.pill,
    borderWidth: 2,
    borderColor: colors.black,
  },
  friendCardBtnDecline: {
    backgroundColor: colors.wrong,
    padding: spacing.sm,
    borderRadius: layout.borderRadius.pill,
    borderWidth: 2,
    borderColor: colors.black,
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
  emptyFriendsSubtext: {
    fontFamily: "Anton_400Regular",
    color: colors.white + "50",
    fontSize: 14,
    textAlign: "center",
  },
});
