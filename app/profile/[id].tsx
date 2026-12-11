import { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  acceptFriendRequest,
  getFriends,
  getProfileById,
  getStoredSession,
  removeFriendship,
  sendFriendRequest,
  updateMyProfile,
  type ProfileDetail,
} from "@/lib/api";
import {
  getSharedPresenceClient,
  type PresenceStatus,
} from "@/lib/realtime";
import { colors, layout, spacing, overlay } from "../../constants/theme";
import { Avatar } from "../../components/ui/Avatar";
import { BackButton } from "../../components/ui/BackButton";
import { CTAButton } from "../../components/ui/Button";
import { ProfileStats } from "../../components/ui/ProfileStats";
import { GameTypePromptModal } from "../../components/modals/GameTypePromptModal";
import type { GameType } from "../../shared/protocol";

const AVATAR_COLORS = ["green", "purple", "orange", "yellow", "blue"] as const;

type ViewedStatus = PresenceStatus | "offline";
type ChallengePhase = "idle" | "sent" | "declined";

interface FriendshipState {
  id: string;
  status: string;
  type: string;
}

function getStatusColor(status: ViewedStatus): string {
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
}

function getStatusLabel(status: ViewedStatus): string {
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
}

// Full-screen profile for leaderboard/friend-list taps. Stats render through
// the shared ProfileStats (same as the modal used from online stories);
// challenge stays the light game-picker popup, no stats page in between.
export default function ProfileScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  const router = useRouter();

  const [ownId, setOwnId] = useState<string | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<ViewedStatus>("offline");
  const [friendship, setFriendship] = useState<FriendshipState | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [showGamePrompt, setShowGamePrompt] = useState(false);
  const [challengePhase, setChallengePhase] = useState<ChallengePhase>("idle");
  const [sentChallengeId, setSentChallengeId] = useState<string | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<string>("green");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const navigatingRef = useRef(false);

  const goBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  }, [router]);

  const refreshFriendship = useCallback(async () => {
    if (!id) return;
    try {
      const data = await getFriends();
      const accepted = data.friends.find((f) => f.profile.id === id);
      if (accepted) {
        setFriendship({ id: accepted.id, status: accepted.status, type: "received" });
        return;
      }
      const incoming = data.incomingRequests.find((f) => f.profile.id === id);
      if (incoming) {
        setFriendship({ id: incoming.id, status: incoming.status, type: "received" });
        return;
      }
      const outgoing = data.outgoingRequests.find((f) => f.profile.id === id);
      if (outgoing) {
        setFriendship({ id: outgoing.id, status: outgoing.status, type: "sent" });
        return;
      }
      setFriendship(null);
    } catch {
      // Friend actions stay hidden until state is known; stats still show.
      setFriendship(null);
    }
  }, [id]);

  // Session + fresh stats + friendship state.
  useEffect(() => {
    let cancelled = false;
    if (!id) {
      setLoadError("Player not found");
      setDetailLoading(false);
      return;
    }
    (async () => {
      const session = await getStoredSession();
      if (cancelled) return;
      if (!session.authToken || !session.profileId) {
        router.replace("/");
        return;
      }
      setOwnId(session.profileId);
      setAuthToken(session.authToken);
      try {
        const fresh = await getProfileById(id);
        if (!cancelled) setDetail(fresh);
      } catch {
        if (!cancelled) setLoadError("Player not found");
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
      await refreshFriendship();
    })();
    return () => {
      cancelled = true;
    };
  }, [id, refreshFriendship, router]);

  // Live presence status + challenge events for this player.
  useEffect(() => {
    if (!authToken || !id || ownId === id) return;
    const presence = getSharedPresenceClient();
    void presence.connect(authToken);
    presence.setStatus("in-lobby");

    const unsubscribers = [
      presence.onRoster((players) => {
        const viewed = players.find((p) => p.profileId === id);
        setStatus(viewed ? viewed.status : "offline");
      }),
      presence.onChallengeSent((msg) => {
        if (msg.toProfileId !== id) return;
        setSentChallengeId(msg.challengeId);
        setChallengePhase("sent");
      }),
      presence.onChallengeAccepted((msg) => {
        if (msg.opponentId !== id || navigatingRef.current) return;
        navigatingRef.current = true;
        router.replace({
          pathname: "/lobby/[roomId]",
          params: {
            roomId: msg.roomId,
            isHost: String(msg.isHost),
            gameType: msg.gameType,
          },
        });
      }),
      presence.onChallengeDeclined((msg) => {
        if (msg.byProfileId !== id) return;
        setSentChallengeId(null);
        setChallengePhase("declined");
      }),
    ];

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      presence.setStatus("idle");
    };
  }, [authToken, id, ownId, router]);

  const handleFriendAction = async () => {
    if (!id || friendBusy) return;
    setFriendBusy(true);
    try {
      if (!friendship) {
        await sendFriendRequest(id);
      } else if (friendship.status === "pending" && friendship.type === "received") {
        await acceptFriendRequest(friendship.id);
      } else {
        await removeFriendship(friendship.id);
      }
      await refreshFriendship();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not update friendship. Try again.");
    } finally {
      setFriendBusy(false);
    }
  };

  const handleDeclineFriendRequest = async () => {
    if (!friendship || friendBusy) return;
    setFriendBusy(true);
    try {
      await removeFriendship(friendship.id);
      await refreshFriendship();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not decline request. Try again.");
    } finally {
      setFriendBusy(false);
    }
  };

  const openEditModal = () => {
    if (!detail) return;
    setEditName(detail.profile.name);
    setEditColor(detail.profile.avatarColor);
    setEditError(null);
    setShowEditModal(true);
  };

  const handleSaveEdit = async () => {
    const name = editName.trim();
    if (name.length < 2 || editSaving || !id) return;
    setEditSaving(true);
    setEditError(null);
    try {
      await updateMyProfile({ name, avatarColor: editColor });
      const fresh = await getProfileById(id);
      setDetail(fresh);
      setShowEditModal(false);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "Could not save profile. Try again.",
      );
    } finally {
      setEditSaving(false);
    }
  };

  const handleSelectGame = (gameType: GameType) => {
    setShowGamePrompt(false);
    if (!id) return;
    getSharedPresenceClient().sendChallenge(id, gameType);
    setSentChallengeId(null);
    setChallengePhase("sent");
  };

  // History loads in pages of 10 on demand (see ProfileStats), so opening a
  // profile never pays for the full match history up front.
  const handleLoadMoreMatches = async (offset: number) => {
    if (!id) return { matches: [], hasMore: false };
    const page = await getProfileById(id, { matchesOffset: offset });
    return {
      matches: page.recentMatches,
      hasMore: page.hasMoreMatches ?? false,
    };
  };

  const handleCancelChallenge = () => {
    if (!id) return;
    if (sentChallengeId) {
      getSharedPresenceClient().cancelChallenge({
        challengeId: sentChallengeId,
        toProfileId: id,
      });
    }
    setSentChallengeId(null);
    setChallengePhase("idle");
  };

  if (detailLoading && !detail) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.green} />
        <Text style={styles.loadingText}>LOADING PROFILE…</Text>
      </View>
    );
  }

  if (!detail) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>
          {loadError ?? "Player not found"}
        </Text>
        <CTAButton label="← BACK HOME" color="white" onPress={() => router.replace("/")} />
      </View>
    );
  }

  const profile = detail.profile;
  const isSelf = ownId === id;
  const memberSince = new Date(profile.createdAt)
    .toLocaleDateString(undefined, { month: "short", year: "numeric" })
    .toUpperCase();
  const statusColor = getStatusColor(status);
  const challengeHint =
    status === "in-game"
      ? "This player is currently in a duel"
      : status === "in-lobby"
        ? "This player is in a lobby right now"
        : status === "offline"
          ? "This player is offline"
          : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgBlack }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: layout.screenPaddingH,
          paddingTop: spacing.xl,
          paddingBottom: spacing.xxl,
        }}
        showsVerticalScrollIndicator={false}
      >
        <BackButton onPress={goBack} style={{ marginBottom: spacing.md }} />

        {/* Identity header */}
        <View style={{ alignItems: "center", marginBottom: spacing.lg }}>
          <Avatar
            name={profile.name}
            colorKey={profile.avatarColor}
            size={96}
            fallbackColor="purple"
          />
          <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {profile.name}
          </Text>
          {!isSelf && (
            <View
              style={[
                styles.statusTag,
                { backgroundColor: status === "offline" ? colors.offwhite : statusColor },
              ]}
            >
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <Text style={styles.statusText}>{getStatusLabel(status)}</Text>
            </View>
          )}
          <Text style={styles.memberSince}>JOINED {memberSince}</Text>
        </View>

        {/* Actions */}
        <View style={{ gap: spacing.sm, marginBottom: spacing.lg }}>
          {isSelf ? (
            <>
              <CTAButton
                label="✏️ EDIT PROFILE"
                color="purple"
                onPress={openEditModal}
              />
              <View style={styles.selfBanner}>
                <Text style={styles.selfBannerText}>🛡️ This is your profile!</Text>
              </View>
            </>
          ) : challengePhase === "sent" ? (
            <>
              <View style={styles.sentBanner}>
                <Text style={styles.sentBannerText}>
                  ⚔️ Challenge sent to {profile.name} — waiting for a response…
                </Text>
              </View>
              <CTAButton
                label="CANCEL CHALLENGE"
                color="wrong"
                variant="outline"
                onPress={handleCancelChallenge}
              />
            </>
          ) : (
            <>
              {challengePhase === "declined" && (
                <View style={styles.declinedBanner}>
                  <Text style={styles.declinedBannerText}>
                    ❌ {profile.name} declined your challenge
                  </Text>
                </View>
              )}
              <CTAButton
                label="⚔️ CHALLENGE DUEL"
                color="green"
                disabled={status !== "idle"}
                onPress={() => setShowGamePrompt(true)}
              />
              {challengeHint && <Text style={styles.hint}>{challengeHint}</Text>}

              {!friendship ? (
                <CTAButton
                  label="➕ ADD FRIEND"
                  color="purple"
                  disabled={friendBusy}
                  onPress={handleFriendAction}
                />
              ) : friendship.status === "pending" ? (
                friendship.type === "sent" ? (
                  <CTAButton
                    label="⏳ REQUEST SENT (CANCEL)"
                    color="orange"
                    variant="outline"
                    disabled={friendBusy}
                    onPress={handleFriendAction}
                  />
                ) : (
                  <>
                    <CTAButton
                      label="✅ ACCEPT REQUEST"
                      color="purple"
                      disabled={friendBusy}
                      onPress={handleFriendAction}
                    />
                    <CTAButton
                      label="❌ DECLINE REQUEST"
                      color="wrong"
                      variant="outline"
                      disabled={friendBusy}
                      onPress={handleDeclineFriendRequest}
                    />
                  </>
                )
              ) : (
                <CTAButton
                  label="👥 REMOVE FRIEND"
                  color="wrong"
                  variant="outline"
                  disabled={friendBusy}
                  onPress={handleFriendAction}
                />
              )}
            </>
          )}
        </View>
        {/* Stats card */}
        <View style={styles.statsCard}>
          <ProfileStats
            detail={detail}
            loading={false}
            viewedUserId={profile.id}
            onLoadMoreMatches={handleLoadMoreMatches}
          />
        </View>

      </ScrollView>

      <GameTypePromptModal
        visible={showGamePrompt}
        targetUser={{ name: profile.name }}
        onSelectGame={handleSelectGame}
        onClose={() => setShowGamePrompt(false)}
      />

      {/* Self-edit modal: name + avatar color, same fields/storage as the
          onboarding editor. Android back dismisses via onRequestClose. */}
      <Modal
        visible={showEditModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowEditModal(false)}
      >
        <View style={styles.editOverlay}>
          <View style={styles.editCard}>
            <Text style={styles.editTitle}>EDIT PROFILE</Text>

            <Avatar
              name={editName.trim() || "?"}
              colorKey={editColor}
              size={64}
              fallbackColor="purple"
            />

            <Text style={styles.editLabel}>USERNAME</Text>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              placeholder="ENTER NICKNAME"
              placeholderTextColor={colors.black + "60"}
              maxLength={15}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.editInput}
            />

            <Text style={styles.editLabel}>AVATAR COLOR</Text>
            <View style={styles.swatchRow}>
              {AVATAR_COLORS.map((colorKey) => {
                const selected = editColor === colorKey;
                return (
                  <TouchableOpacity
                    key={colorKey}
                    accessibilityRole="button"
                    accessibilityLabel={`Avatar color ${colorKey}`}
                    activeOpacity={0.8}
                    onPress={() => setEditColor(colorKey)}
                    style={[
                      styles.swatch,
                      {
                        backgroundColor:
                          colors[colorKey as keyof typeof colors] ??
                          colors.green,
                        borderWidth: selected ? 4 : 2,
                      },
                    ]}
                  />
                );
              })}
            </View>

            {editError && <Text style={styles.editError}>⚠️ {editError}</Text>}

            <View style={{ gap: spacing.sm, marginTop: spacing.md, width: "100%" }}>
              <CTAButton
                label={editSaving ? "SAVING…" : "SAVE CHANGES 💾"}
                color="green"
                disabled={editName.trim().length < 2 || editSaving}
                onPress={handleSaveEdit}
              />
              <CTAButton
                label="CANCEL"
                color="black"
                variant="outline"
                onPress={() => setShowEditModal(false)}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  editOverlay: {
    flex: 1,
    backgroundColor: overlay(0.7),
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.md,
  },
  editCard: {
    backgroundColor: colors.white,
    borderRadius: layout.borderRadius.xl,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    padding: spacing.lg,
    width: "100%",
    maxWidth: 420,
    alignItems: "center",
    shadowColor: colors.black,
    shadowOffset: { width: 5, height: 5 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  editTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 24,
    color: colors.black,
    marginBottom: spacing.md,
  },
  editLabel: {
    fontFamily: "Anton_400Regular",
    fontSize: 13,
    color: colors.black + "80",
    alignSelf: "flex-start",
    marginTop: spacing.md,
    marginBottom: spacing.xs,
    letterSpacing: 0.5,
  },
  editInput: {
    fontFamily: "Anton_400Regular",
    width: "100%",
    backgroundColor: colors.offwhite,
    color: colors.black,
    fontSize: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: layout.borderRadius.md,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
  },
  swatchRow: {
    flexDirection: "row",
    gap: spacing.sm,
    alignSelf: "flex-start",
  },
  swatch: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderColor: colors.black,
  },
  editError: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.wrong,
    textAlign: "center",
    textTransform: "uppercase",
    marginTop: spacing.md,
  },
  center: {
    flex: 1,
    backgroundColor: colors.bgBlack,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
    gap: spacing.md,
  },
  loadingText: {
    fontFamily: "Anton_400Regular",
    color: colors.white,
    fontSize: 16,
    letterSpacing: 1,
  },
  errorText: {
    fontFamily: "Anton_400Regular",
    color: colors.wrong,
    fontSize: 20,
    textAlign: "center",
  },
  name: {
    fontFamily: "Anton_400Regular",
    fontSize: 34,
    lineHeight: 42,
    color: colors.white,
    textTransform: "uppercase",
    marginTop: spacing.md,
  },
  statusTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    marginTop: spacing.sm,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.black,
  },
  statusText: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    letterSpacing: 1.5,
    color: colors.black,
  },
  memberSince: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    color: colors.white + "70",
    marginTop: spacing.sm,
  },
  statsCard: {
    backgroundColor: colors.white,
    borderRadius: layout.borderRadius.xl,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    padding: spacing.lg,
    shadowColor: colors.black,
    shadowOffset: { width: 5, height: 5 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  selfBanner: {
    backgroundColor: colors.green + "25",
    borderWidth: 2,
    borderColor: colors.green,
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    alignItems: "center",
  },
  selfBannerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.white,
    textTransform: "uppercase",
  },
  sentBanner: {
    backgroundColor: colors.yellow,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    alignItems: "center",
  },
  sentBannerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black,
    textAlign: "center",
  },
  declinedBanner: {
    backgroundColor: colors.wrong,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    alignItems: "center",
  },
  declinedBannerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.white,
    textAlign: "center",
  },
  hint: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    letterSpacing: 0.5,
    color: colors.white + "70",
    textAlign: "center",
  },
});
