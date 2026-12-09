import { useState, useEffect, useRef, useCallback } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Modal,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  useWindowDimensions,
  Image,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCameraPermissions } from "expo-camera";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInUp,
  ZoomIn,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  Easing,
} from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useNetInfo } from "@react-native-community/netinfo";
import {
  ApiError,
  acceptFriendRequest,
  checkName,
  claimLegacyProfile,
  clearStoredAuthToken,
  createProfile,
  createRoom,
  getFriends,
  getLeaderboard,
  getMyProfile,
  getStoredSession,
  removeFriendship,
  searchProfiles,
  sendFriendRequest,
  updateMyProfile,
  type FriendshipEntry,
  type Profile,
} from "@/lib/api";
import {
  getSharedPresenceClient,
  type GameType,
  type PresenceServerMessage,
} from "@/lib/realtime";
import { generateRandomUsername } from "@/lib/username";
import { colors, layout, spacing } from "../constants/theme";
import { CTAButton } from "../components/Button";

// Screen Components
import { OnboardingScreen } from "../components/screens/OnboardingScreen";
import { ChooseScreen } from "../components/screens/ChooseScreen";
import { DuelOptionsScreen } from "../components/screens/DuelOptionsScreen";
import { FriendsListScreen } from "../components/screens/FriendsListScreen";
import { LeaderboardScreen } from "../components/screens/LeaderboardScreen";
import { StreakScreen } from "../components/screens/StreakScreen";

// Modal Components
import { WelcomeWizardModal } from "../components/modals/WelcomeWizardModal";
import { StreakCelebrationModal } from "../components/modals/StreakCelebrationModal";
import {
  UserProfileModal,
  type UserProfileModalUser,
} from "../components/modals/UserProfileModal";
import { IncomingChallengeModal } from "../components/modals/IncomingChallengeModal";
import { OutgoingChallengeModal } from "../components/modals/OutgoingChallengeModal";
import { GameTypePromptModal } from "../components/modals/GameTypePromptModal";
import { QrCodeScannerModal } from "../components/modals/QrCodeScannerModal";
import { ConnectionOfflineModal } from "../components/modals/ConnectionOfflineModal";

type ScreenState = "onboarding" | "choose" | "duel-options" | "friends-list" | "leaderboard" | "streak";



export default function HomeScreen() {
  const router = useRouter();
  const netInfo = useNetInfo();
  const isConnected = netInfo.isConnected !== false;
  const { width: windowWidth } = useWindowDimensions();
  const isMobile = windowWidth < 600;
  const { redirectRoomId, gameType: redirectGameType } = useLocalSearchParams<{ redirectRoomId?: string; gameType?: string }>();
  const [isLoaded, setIsLoaded] = useState(false);
  const [profileId, setProfileId] = useState("");
  const [name, setName] = useState("");
  const [debouncedName, setDebouncedName] = useState("");
  const [avatarColor, setAvatarColor] = useState("green");
  
  const handleNameChange = (val: string) => {
    setName(val);
    setIsNameEdited(true);
  };
  const [joinCode, setJoinCode] = useState("");
  const [screenState, setScreenState] = useState<ScreenState>("choose");
  const [showScanner, setShowScanner] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [selectedGame, setSelectedGame] = useState<"math" | "tug" | "quiz" | "flags">("math");

  // Game challenge contextual states
  const [cameFromGameSelection, setCameFromGameSelection] = useState(false);
  const [challengeTargetUser, setChallengeTargetUser] = useState<UserProfileModalUser | null>(null);
  const [showGamePromptModal, setShowGamePromptModal] = useState(false);

  // Social & Matchmaking States
  const [selectedUser, setSelectedUser] = useState<UserProfileModalUser | null>(null);
  const [showUserModal, setShowUserModal] = useState(false);
  const [isSearchingMatch, setIsSearchingMatch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");

  // Cloudflare REST + Presence state
  const [myProfile, setMyProfile] = useState<Profile | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [nameCheckAvailable, setNameCheckAvailable] = useState<boolean | null>(null);
  const [searchResults, setSearchResults] = useState<Profile[]>([]);
  const [isSearchingPlayers, setIsSearchingPlayers] = useState(false);
  const [friends, setFriends] = useState<FriendshipEntry[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendshipEntry[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendshipEntry[]>([]);
  const [lbEntries, setLbEntries] = useState<Profile[]>([]);
  const [lbHasMore, setLbHasMore] = useState(false);
  const [lbLoading, setLbLoading] = useState(false);
  const [lbLoadingMore, setLbLoadingMore] = useState(false);
  const [incomingChallenge, setIncomingChallenge] = useState<
    Extract<PresenceServerMessage, { type: "challenge_incoming" }> | null
  >(null);
  const [sentChallenge, setSentChallenge] = useState<
    Extract<PresenceServerMessage, { type: "challenge_sent" }> | null
  >(null);
  const [sentChallengeStatus, setSentChallengeStatus] = useState<"pending" | "declined">("pending");
  const [showStreakCelebration, setShowStreakCelebration] = useState(false);
  const [showWelcomeModal, setShowWelcomeModal] = useState(false);
  const [showColorDropdown, setShowColorDropdown] = useState(false);
  const [isNameEdited, setIsNameEdited] = useState(false);

  useEffect(() => {
    setIsNameEdited(false);
  }, [screenState, showWelcomeModal]);

  useEffect(() => {
    const checkStreakCelebration = async () => {
      try {
        const val = await AsyncStorage.getItem("triggerStreakCelebration");
        if (val === "true") {
          await AsyncStorage.removeItem("triggerStreakCelebration");
          setShowStreakCelebration(true);
        }
      } catch (err) {
        console.error(err);
      }
    };
    if (screenState === "choose") {
      checkStreakCelebration();
    }
  }, [screenState]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 300);

    return () => {
      clearTimeout(handler);
    };
  }, [searchQuery]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedName(name);
    }, 300);

    return () => {
      clearTimeout(handler);
    };
  }, [name]);

  const processedChallenges = useRef<Record<string, boolean>>({});
  const lbHasMoreRef = useRef(false);
  const lbLoadingMoreRef = useRef(false);
  const lbOffsetRef = useRef(0);
  const sentChallengeRef = useRef<Extract<PresenceServerMessage, { type: "challenge_sent" }> | null>(null);

  // Pulse animation for finding match
  const pulseScale = useSharedValue(1);
  useEffect(() => {
    if (isSearchingMatch) {
      pulseScale.value = withRepeat(
        withSequence(
          withTiming(1.15, { duration: 800, easing: Easing.inOut(Easing.ease) }),
          withTiming(1.0, { duration: 800, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        false
      );
    } else {
      pulseScale.value = 1;
    }
  }, [isSearchingMatch]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulseScale.value }],
  }));

  const hydrateProfile = (profile: Profile) => {
    setProfileId(profile.id);
    setMyProfile(profile);
    setName(profile.name);
    setAvatarColor(profile.avatarColor);
  };

  const randomAvatarColor = () =>
    ["green", "purple", "orange", "yellow", "blue"][
      Math.floor(Math.random() * 5)
    ];

  const redirectToLobbyAsGuest = useCallback(() => {
    if (!redirectRoomId) return;
    router.replace({
      pathname: "/lobby/[roomId]",
      params: { roomId: redirectRoomId, isHost: "false", gameType: redirectGameType },
    });
  }, [redirectRoomId, redirectGameType, router]);

  // 1. Initial Load & Auto Profile Assignment (REST auth, SPEC 3.3A)
  useEffect(() => {
    const loadProfile = async () => {
      try {
        const session = await getStoredSession();

        if (session.authToken) {
          try {
            hydrateProfile(await getMyProfile());
            redirectToLobbyAsGuest();
            return;
          } catch (err) {
            const status = err instanceof ApiError ? err.status : null;
            if (status === 401 || status === 404) {
              await clearStoredAuthToken();
            } else if (session.profileId) {
              // Offline / transient failure: stay usable with the stored identity.
              setProfileId(session.profileId);
              setName(session.userName || generateRandomUsername());
              setAvatarColor(session.avatarColor || randomAvatarColor());
              redirectToLobbyAsGuest();
              return;
            }
          }
        }

        if (session.profileId && !session.authToken) {
          // Upgrading user from the InstantDB build: claim the migrated profile
          // (only succeeds when the Worker has ALLOW_LEGACY_CLAIM=true).
          try {
            const { profile } = await claimLegacyProfile(session.profileId);
            hydrateProfile(profile);
            redirectToLobbyAsGuest();
            return;
          } catch {
            // Claim disabled or profile not migrated: fall through to onboarding.
          }
        }

        // New visitor: generate in-memory defaults and show the welcome wizard
        // to prevent db bloat/DDoS bloating. Nothing is persisted server-side
        // until the wizard is confirmed (POST /api/profiles).
        setProfileId("");
        setName(generateRandomUsername());
        setAvatarColor(randomAvatarColor());
        setShowWelcomeModal(true);
      } catch (err) {
        console.error("Error loading profile", err);
      } finally {
        setIsLoaded(true);
      }
    };
    loadProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Online roster via PresenceClient WebSocket (zero polling, zero DB heartbeat)
  const [onlineProfiles, setOnlineProfiles] = useState<
    { id: string; name: string; avatarColor: string; status: "idle" | "in-lobby" | "in-game"; connectedAt?: number }[]
  >([]);

  const refreshFriends = useCallback(async () => {
    try {
      const data = await getFriends();
      setFriends(data.friends);
      setIncomingRequests(data.incomingRequests);
      setOutgoingRequests(data.outgoingRequests);
    } catch (err) {
      console.error("Error loading friends", err);
    }
  }, []);

  useEffect(() => {
    if (profileId) {
      void refreshFriends();
    }
  }, [profileId, screenState, refreshFriends]);

  const pendingCount = incomingRequests.filter((f) => f.status === "pending").length;

  // 3. Username uniqueness check (debounced REST call, server excludes self)
  const nameToCheck = debouncedName.trim();

  useEffect(() => {
    if (nameToCheck.length < 3) {
      setNameCheckAvailable(null);
      return;
    }
    let cancelled = false;
    checkName(nameToCheck, myProfile?.id)
      .then((res) => {
        if (!cancelled) setNameCheckAvailable(res.available);
      })
      .catch(() => {
        if (!cancelled) setNameCheckAvailable(null);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedName, nameToCheck, myProfile?.id]);

  const isUsernameTaken = !!(
    isNameEdited &&
    nameToCheck.length >= 3 &&
    name.trim().toLowerCase() === nameToCheck.toLowerCase() &&
    name.trim().toLowerCase() !== myProfile?.name?.trim().toLowerCase() &&
    nameCheckAvailable === false
  );

  // 4. Player search (debounced REST call; server requires >= 2 chars)
  useEffect(() => {
    const q = debouncedSearchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setIsSearchingPlayers(false);
      return;
    }
    let cancelled = false;
    setIsSearchingPlayers(true);
    searchProfiles(q, 20)
      .then((results) => {
        if (!cancelled) {
          setSearchResults(results.filter((p) => p.id !== profileId));
        }
      })
      .catch(() => {
        if (!cancelled) setSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setIsSearchingPlayers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSearchQuery, profileId]);

  // 5. Leaderboard (paginated REST fetch on screen entry + infinite scroll)
  useEffect(() => {
    if (screenState !== "leaderboard") return;
    let cancelled = false;
    setLbLoading(true);
    getLeaderboard(20, 0)
      .then((res) => {
        if (cancelled) return;
        lbOffsetRef.current = res.entries.length;
        setLbEntries(res.entries);
        setLbHasMore(res.hasMore);
        lbHasMoreRef.current = res.hasMore;
      })
      .catch((err) => {
        if (!cancelled) console.error("Error loading leaderboard", err);
      })
      .finally(() => {
        if (!cancelled) setLbLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [screenState]);

  const handleLoadMoreLeaderboard = useCallback(() => {
    if (!lbHasMoreRef.current || lbLoadingMoreRef.current) return;
    lbLoadingMoreRef.current = true;
    setLbLoadingMore(true);
    getLeaderboard(20, lbOffsetRef.current)
      .then((res) => {
        lbOffsetRef.current += res.entries.length;
        setLbEntries((prev) => [...prev, ...res.entries]);
        setLbHasMore(res.hasMore);
        lbHasMoreRef.current = res.hasMore;
      })
      .catch((err) => console.error("Error loading leaderboard", err))
      .finally(() => {
        lbLoadingMoreRef.current = false;
        setLbLoadingMore(false);
      });
  }, []);

  // 6. PresenceClient wiring: roster, direct challenges, and quick match.
  // The shared client stays connected across lobby/duel navigation; this
  // screen only needs its listeners while it is mounted.
  useEffect(() => {
    if (!myProfile) return;

    const presence = getSharedPresenceClient();
    void presence.connect();
    presence.setStatus("idle");

    const unsubscribers = [
      presence.onRoster((players) => {
        setOnlineProfiles(
          players
            .filter((p) => p.profileId !== myProfile.id)
            .map((p) => ({
              id: p.profileId,
              name: p.name,
              avatarColor: p.avatarColor,
              status: p.status,
              connectedAt: p.connectedAt,
            }))
        );
      }),
      presence.onChallengeIncoming((msg) => {
        setIncomingChallenge(msg);
      }),
      presence.onChallengeSent((msg) => {
        setSentChallenge(msg);
        setSentChallengeStatus("pending");
      }),
      presence.onChallengeAccepted((msg) => {
        if (processedChallenges.current[msg.challengeId]) return;
        processedChallenges.current[msg.challengeId] = true;
        setSentChallenge(null);
        setIncomingChallenge(null);
        setIsSearchingMatch(false);
        router.push({
          pathname: "/lobby/[roomId]",
          params: {
            roomId: msg.roomId,
            isHost: String(msg.isHost),
            gameType: msg.gameType,
          },
        });
      }),
      presence.onChallengeDeclined((msg) => {
        if (sentChallengeRef.current?.challengeId === msg.challengeId) {
          setSentChallengeStatus("declined");
        }
      }),
      presence.onChallengeCancelled((msg) => {
        setIncomingChallenge((current) =>
          current?.challengeId === msg.challengeId ? null : current
        );
      }),
      presence.onQuickMatchWaiting(() => {
        setIsSearchingMatch(true);
      }),
      presence.onQuickMatchFound((msg) => {
        setIsSearchingMatch(false);
        router.push({
          pathname: "/lobby/[roomId]",
          params: {
            roomId: msg.roomId,
            isHost: String(msg.isHost),
            autoStart: "true",
            gameType: msg.gameType,
          },
        });
      }),
      presence.onQuickMatchCancelled(() => {
        setIsSearchingMatch(false);
      }),
      presence.onError((msg) => {
        if (
          msg.code === "PLAYER_OFFLINE" ||
          msg.code === "CHALLENGE_NOT_FOUND" ||
          msg.code === "INVALID_GAME_TYPE" ||
          msg.code === "INVALID_CHALLENGE"
        ) {
          alert(msg.message);
        } else if (msg.code === "MATCHMAKER_ERROR") {
          setIsSearchingMatch(false);
          alert(msg.message);
        }
      }),
    ];

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myProfile?.id]);

  sentChallengeRef.current = sentChallenge;

  // Enrich a selected user with live presence status (when available) so the
  // profile modal can enable/disable challenges accurately.
  const handleSelectedUser = (user: any) => {
    if (!user) {
      setSelectedUser(null);
      return;
    }
    const online = onlineProfiles.find((p) => p.id === user.id);
    setSelectedUser({
      id: user.id,
      name: user.name,
      avatarColor: user.avatarColor,
      wins: user.wins,
      losses: user.losses,
      status: online?.status ?? user.status ?? "offline",
    });
  };

  const profileErrorMessage = (err: unknown, fallback: string) =>
    err instanceof ApiError ? err.message : fallback;

  // Profile Save (editing username and avatar color)
  const handleSaveName = async () => {
    if (!name.trim()) return;
    setIsSavingProfile(true);
    setProfileError(null);
    try {
      const updated = myProfile
        ? await updateMyProfile({ name: name.trim(), avatarColor })
        : (await createProfile({ name: name.trim(), avatarColor })).profile;
      hydrateProfile(updated);
      setScreenState("choose");
      setIsNameEdited(false);
    } catch (err) {
      console.error(err);
      setProfileError(profileErrorMessage(err, "Could not save profile. Try again."));
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Welcome profile confirmation: creates the profile in D1 and persists the
  // server-issued auth token (createProfile handles AsyncStorage).
  const handleCreateProfile = async () => {
    if (!name.trim()) return;
    setIsSavingProfile(true);
    setProfileError(null);
    try {
      const { profile } = await createProfile({
        name: name.trim(),
        avatarColor,
      });
      hydrateProfile(profile);
      setShowWelcomeModal(false);
      setIsNameEdited(false);

      if (redirectRoomId) {
        router.replace({
          pathname: "/lobby/[roomId]",
          params: { roomId: redirectRoomId, isHost: "false", gameType: redirectGameType },
        });
      }
    } catch (err) {
      console.error("Error creating profile", err);
      setProfileError(profileErrorMessage(err, "Could not create profile. Try again."));
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleCreateRoom = async () => {
    try {
      const { roomId } = await createRoom();
      router.push({
        pathname: "/lobby/[roomId]",
        params: { roomId, isHost: "true", gameType: selectedGame },
      });
    } catch (err) {
      console.error(err);
      alert(profileErrorMessage(err, "Could not create a room. Try again."));
    }
  };

  const handleJoinRoom = () => {
    if (!joinCode.trim()) return;
    router.push({
      pathname: "/lobby/[roomId]",
      params: { roomId: joinCode.trim().toUpperCase(), isHost: "false" },
    });
  };

  const handleOpenScanner = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) return;
    }
    setScanned(false);
    setShowScanner(true);
  };

  const handleBarCodeScanned = ({ data }: { type: string; data: string }) => {
    if (scanned) return;
    setScanned(true);
    setShowScanner(false);
    const code = data.trim();
    if (code) {
      setJoinCode(code);
      router.push({
        pathname: "/lobby/[roomId]",
        params: { roomId: code, isHost: "false" },
      });
    }
  };

  // Matchmaking (Quick Match) via PresenceHubDO -> MatchmakerDO.
  // Navigation happens in the onQuickMatchFound listener above.
  const handleQuickMatch = () => {
    if (selectedGame === "quiz" || selectedGame === "flags") return;
    setIsSearchingMatch(true);
    getSharedPresenceClient().joinQuickMatch(selectedGame as "math" | "tug");
  };

  const handleCancelSearch = () => {
    getSharedPresenceClient().cancelQuickMatch();
    setIsSearchingMatch(false);
  };

  // Friendship Actions (REST)
  const getFriendship = (userId: string) => {
    const accepted = friends.find((f) => f.profile.id === userId);
    if (accepted) return { id: accepted.id, status: accepted.status, type: "received" };

    const received = incomingRequests.find((f) => f.profile.id === userId);
    if (received) return { id: received.id, status: received.status, type: "received" };

    const sent = outgoingRequests.find((f) => f.profile.id === userId);
    if (sent) return { id: sent.id, status: sent.status, type: "sent" };

    return null;
  };

  const handleFriendAction = async (targetUser: { id: string }) => {
    const friendState = getFriendship(targetUser.id);
    try {
      if (!friendState) {
        await sendFriendRequest(targetUser.id);
      } else if (friendState.status === "pending" && friendState.type === "received") {
        await acceptFriendRequest(friendState.id);
      } else {
        await removeFriendship(friendState.id);
      }
      await refreshFriends();
    } catch (err) {
      console.error(err);
      alert(profileErrorMessage(err, "Could not update friendship. Try again."));
    }
  };

  const handleDeclineFriendRequest = async (targetUser: { id: string }) => {
    const friendState = getFriendship(targetUser.id);
    if (!friendState) return;
    try {
      await removeFriendship(friendState.id);
      await refreshFriends();
    } catch (err) {
      console.error(err);
      alert(profileErrorMessage(err, "Could not decline request. Try again."));
    }
  };

  // Challenge Action execution helper: the PresenceHubDO routes the challenge
  // and generates the roomId on accept (answers to onChallengeAccepted).
  const executeChallenge = (targetUser: { id: string }, gameType: GameType) => {
    setShowUserModal(false);
    setShowGamePromptModal(false);
    setChallengeTargetUser(null);
    getSharedPresenceClient().sendChallenge(targetUser.id, gameType);
  };

  // Challenge Action
  const handleChallengeUser = (targetUser: any) => {
    if (cameFromGameSelection) {
      executeChallenge(targetUser, selectedGame);
    } else {
      setChallengeTargetUser(targetUser);
      setShowGamePromptModal(true);
    }
  };

  // Accept Challenge (navigation happens on the challenge_accepted event,
  // which the hub sends to both players with the generated roomId)
  const handleAcceptChallenge = () => {
    if (!incomingChallenge) return;
    const challenge = incomingChallenge;
    setIncomingChallenge(null);
    getSharedPresenceClient().respondChallenge({
      challengeId: challenge.challengeId,
      fromProfileId: challenge.fromProfileId,
      accept: true,
      gameType: challenge.gameType,
    });
  };

  // Decline Challenge
  const handleDeclineChallenge = () => {
    if (!incomingChallenge) return;
    const challenge = incomingChallenge;
    setIncomingChallenge(null);
    getSharedPresenceClient().respondChallenge({
      challengeId: challenge.challengeId,
      fromProfileId: challenge.fromProfileId,
      accept: false,
      gameType: challenge.gameType,
    });
  };

  // Dismiss/Cancel Outgoing Challenge
  const handleDismissSentChallenge = () => {
    if (sentChallenge && sentChallengeStatus === "pending") {
      getSharedPresenceClient().cancelChallenge({
        challengeId: sentChallenge.challengeId,
        toProfileId: sentChallenge.toProfileId,
      });
    }
    setSentChallenge(null);
    setSentChallengeStatus("pending");
  };

  if (!isLoaded) {
    return (
      <View style={[styles.loadingContainer, { gap: spacing.lg }]}>
        <Image
          source={require("../assets/images/logo.png")}
          style={{ width: 140, height: 140 }}
          resizeMode="contain"
        />
        <ActivityIndicator size="large" color={colors.green} />
      </View>
    );
  }

  // Safely fallback to FadeIn if ZoomIn is not defined (e.g., on web bundle versions of reanimated)
  const zoomInAnimation = (typeof ZoomIn !== "undefined" && ZoomIn)
    ? ZoomIn.duration(400).springify()
    : FadeIn.duration(400).springify();

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgBlack }}>

      <OnboardingScreen
        visible={screenState === "onboarding"}
        name={name}
        setName={handleNameChange}
        avatarColor={avatarColor}
        setAvatarColor={setAvatarColor}
        myProfile={myProfile}
        showColorDropdown={showColorDropdown}
        setShowColorDropdown={setShowColorDropdown}
        handleSaveName={handleSaveName}
        setScreenState={setScreenState}
        isUsernameTaken={isUsernameTaken}
        isSaving={isSavingProfile}
        errorMessage={profileError}
      />

      <ChooseScreen
        visible={screenState === "choose"}
        name={name}
        avatarColor={avatarColor}
        myProfile={myProfile}
        pendingCount={pendingCount}
        onlineProfiles={onlineProfiles}
        setSelectedGame={setSelectedGame}
        setSelectedUser={handleSelectedUser}
        setShowUserModal={setShowUserModal}
        setScreenState={setScreenState}
        setCameFromGameSelection={setCameFromGameSelection}
      />

      <DuelOptionsScreen
        visible={screenState === "duel-options"}
        selectedGame={selectedGame}
        pendingCount={pendingCount}
        joinCode={joinCode}
        setJoinCode={setJoinCode}
        handleQuickMatch={handleQuickMatch}
        handleCreateRoom={handleCreateRoom}
        handleJoinRoom={handleJoinRoom}
        handleOpenScanner={handleOpenScanner}
        setScreenState={setScreenState}
        setCameFromGameSelection={setCameFromGameSelection}
      />

      <FriendsListScreen
        visible={screenState === "friends-list"}
        cameFromGameSelection={cameFromGameSelection}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        debouncedSearchQuery={debouncedSearchQuery}
        searchResults={searchResults}
        isSearching={isSearchingPlayers}
        getFriendship={getFriendship}
        handleFriendAction={handleFriendAction}
        handleDeclineFriendRequest={handleDeclineFriendRequest}
        handleChallengeUser={handleChallengeUser}
        setSelectedUser={handleSelectedUser}
        setShowUserModal={setShowUserModal}
        setScreenState={setScreenState}
        friends={friends}
        incomingRequests={incomingRequests}
      />

      <LeaderboardScreen
        visible={screenState === "leaderboard"}
        entries={lbEntries}
        hasMore={lbHasMore}
        isLoading={lbLoading}
        isLoadingMore={lbLoadingMore}
        onLoadMore={handleLoadMoreLeaderboard}
        profileId={profileId}
        myProfile={myProfile}
        setSelectedUser={handleSelectedUser}
        setShowUserModal={setShowUserModal}
        handleChallengeUser={handleChallengeUser}
        setScreenState={setScreenState}
      />

      <StreakScreen
        visible={screenState === "streak"}
        myProfile={myProfile}
        isMobile={isMobile}
        setScreenState={setScreenState}
      />

      {/* 2. Global Overlays & Modals */}
      <WelcomeWizardModal
        visible={showWelcomeModal}
        name={name}
        setName={handleNameChange}
        avatarColor={avatarColor}
        zoomInAnimation={zoomInAnimation}
        onContinue={handleCreateProfile}
        isUsernameTaken={isUsernameTaken}
      />

      <StreakCelebrationModal
        visible={showStreakCelebration}
        streakCount={myProfile?.streakCount || 0}
        zoomInAnimation={zoomInAnimation}
        onClose={() => setShowStreakCelebration(false)}
      />

      <UserProfileModal
        visible={showUserModal && selectedUser !== null}
        selectedUser={selectedUser}
        profileId={profileId}
        getFriendship={getFriendship}
        handleFriendAction={handleFriendAction}
        handleDeclineFriendRequest={handleDeclineFriendRequest}
        handleChallengeUser={handleChallengeUser}
        onClose={() => setShowUserModal(false)}
      />

      <IncomingChallengeModal
        visible={!!incomingChallenge}
        challengerName={incomingChallenge?.fromName || ""}
        gameType={incomingChallenge?.gameType}
        onAccept={handleAcceptChallenge}
        onDecline={handleDeclineChallenge}
      />

      <OutgoingChallengeModal
        visible={!!sentChallenge}
        status={sentChallengeStatus}
        challengedName={sentChallenge?.toName || ""}
        gameType={sentChallenge?.gameType}
        onDismiss={handleDismissSentChallenge}
      />

      <GameTypePromptModal
        visible={showGamePromptModal && challengeTargetUser !== null}
        targetUser={challengeTargetUser}
        onSelectGame={(gameType) => {
          if (challengeTargetUser) executeChallenge(challengeTargetUser, gameType);
        }}
        onClose={() => {
          setShowGamePromptModal(false);
          setChallengeTargetUser(null);
        }}
      />

      <QrCodeScannerModal
        visible={showScanner}
        scanned={scanned}
        onBarCodeScanned={handleBarCodeScanned}
        onClose={() => setShowScanner(false)}
      />

      <ConnectionOfflineModal
        visible={!isConnected}
        zoomInAnimation={zoomInAnimation}
      />

      {/* 3. Searching Match Overlay */}
      {isSearchingMatch && (
        <View style={styles.matchmakingOverlay}>
          <Animated.View style={[styles.matchmakingRing, pulseStyle]}>
            <Text style={{ fontSize: 72 }}>⚡</Text>
          </Animated.View>
          <Text style={styles.matchmakingTitle}>FINDING RIVAL...</Text>
          <Text style={styles.matchmakingSub}>SEARCHING AUTOMATICALLY FOR AN ACTIVE PLAYER</Text>
          <View style={{ width: "80%", maxWidth: 300, marginTop: spacing.xl }}>
            <CTAButton label="CANCEL SEARCH" color="white" onPress={handleCancelSearch} />
          </View>
        </View>
      )}

    </View>
  );
}

const VIEWFINDER_SIZE = 250;

const styles = StyleSheet.create({
  youBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  youBadgeText: {
    fontFamily: "Anton_400Regular",
    fontSize: 9,
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: colors.bgBlack,
    justifyContent: "center",
    alignItems: "center",
  },
  gameSelectCard: {
    width: "100%",
    backgroundColor: colors.offwhite,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.xs,
  },
  gameSelectTag: {
    fontFamily: "Anton_400Regular",
    fontSize: 10,
    color: colors.white,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: layout.borderRadius.pill,
    alignSelf: "flex-start",
    marginBottom: 4,
    textTransform: "uppercase",
  },
  gameSelectTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 20,
    color: colors.black,
    marginBottom: 2,
  },
  gameSelectDesc: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    color: colors.black + "80",
  },
  title: {
    fontFamily: "Anton_400Regular",
    fontSize: 64,
    lineHeight: 64,
    textAlign: "center",
    textTransform: "uppercase",
  },
  label: {
    fontFamily: "Anton_400Regular",
    fontSize: 20,
    color: colors.white,
    marginBottom: spacing.sm,
    textTransform: "uppercase",
  },
  input: {
    backgroundColor: colors.black,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.white,
    borderRadius: layout.borderRadius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    fontSize: 24,
    fontFamily: "Anton_400Regular",
    color: colors.white,
  },
  profileHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.sm,
    paddingHorizontal: layout.screenPaddingH,
  },
  profileName: {
    color: colors.white,
    fontFamily: "Anton_400Regular",
    fontSize: 20,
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
  // Stories Bar Styles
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
    textTransform: "uppercase",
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
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: spacing.sm,
  },
  dividerLine: {
    flex: 1,
    height: 2,
    backgroundColor: colors.black + "20",
  },
  dividerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black + "50",
    marginHorizontal: spacing.sm,
  },
  joinInput: {
    backgroundColor: colors.white,
    color: colors.black,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    fontSize: 20,
    fontFamily: "Anton_400Regular",
    paddingVertical: spacing.md,
    textAlign: "center",
    marginVertical: spacing.xs,
    textTransform: "uppercase",
  },
  // Scanner styles
  scannerContainer: { flex: 1, backgroundColor: colors.black },
  scannerOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center" },
  overlayTop: { flex: 1, width: "100%", backgroundColor: "rgba(10, 10, 10, 0.8)", justifyContent: "flex-end", alignItems: "center", paddingBottom: spacing.xl, paddingHorizontal: spacing.xl },
  overlayMiddle: { flexDirection: "row", height: VIEWFINDER_SIZE },
  overlaySide: { flex: 1, backgroundColor: "rgba(10, 10, 10, 0.8)" },
  viewfinder: { width: VIEWFINDER_SIZE, height: VIEWFINDER_SIZE, position: "relative" },
  overlayBottom: { flex: 1, width: "100%", backgroundColor: "rgba(10, 10, 10, 0.8)", alignItems: "center", paddingTop: spacing.xl },
  scannerTitle: { fontFamily: "Anton_400Regular", color: colors.white, fontSize: 32, textAlign: "center" },
  corner: { position: "absolute", width: 32, height: 32, borderColor: colors.green },
  cornerTL: { top: 0, left: 0, borderTopWidth: 6, borderLeftWidth: 6, borderTopLeftRadius: 16 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 6, borderRightWidth: 6, borderTopRightRadius: 16 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 6, borderLeftWidth: 6, borderBottomLeftRadius: 16 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 6, borderRightWidth: 6, borderBottomRightRadius: 16 },

  // Friends List Styles
  sectionHeader: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.white + "80",
    marginBottom: spacing.xs,
    letterSpacing: 1.5,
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

  // Matchmaking Overlay
  matchmakingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(10, 10, 10, 0.95)",
    zIndex: 1000,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
  },
  matchmakingRing: {
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 6,
    borderColor: colors.orange,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: spacing.xl,
  },
  matchmakingTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 36,
    color: colors.orange,
    textAlign: "center",
  },
  matchmakingSub: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.white + "60",
    textAlign: "center",
    marginTop: spacing.xs,
  },

  // Incoming Challenge Modal
  challengeModalContainer: {
    flex: 1,
    backgroundColor: "rgba(10, 10, 10, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
  },
  challengeCard: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
    shadowColor: colors.black,
    shadowOffset: { width: 6, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 5,
  },
  challengeIcon: {
    fontSize: 64,
    marginBottom: spacing.sm,
  },
  challengeTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 32,
    color: colors.black,
    textAlign: "center",
    marginBottom: spacing.xs,
  },
  challengeMsg: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black + "80",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: spacing.lg,
  },

  // Player Detail Card Modal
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
    fontSize: 48,
    color: colors.black,
  },
  userModalName: {
    fontFamily: "Anton_400Regular",
    fontSize: 28,
    color: colors.black,
    marginBottom: spacing.xs,
  },
  userStatusTag: {
    borderWidth: 2,
    borderRadius: layout.borderRadius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 2,
    marginBottom: spacing.md,
  },
  userStatusText: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
  },
  statsCard: {
    flexDirection: "row",
    backgroundColor: colors.offwhite,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    paddingVertical: spacing.md,
    width: "100%",
    marginBottom: spacing.md,
  },
  statsCol: {
    flex: 1,
    alignItems: "center",
  },
  statsNum: {
    fontFamily: "Anton_400Regular",
    fontSize: 32,
    color: colors.black,
  },
  statsLbl: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.black + "60",
  },
  statsDivider: {
    width: 2,
    backgroundColor: colors.black + "20",
  },
  friendsBadge: {
    position: "absolute",
    top: -8,
    right: -8,
    backgroundColor: colors.wrong,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 5,
    borderWidth: 1.5,
    borderColor: colors.black,
    zIndex: 10,
  },
  friendsCardBadge: {
    position: "absolute",
    top: -6,
    right: -6,
    backgroundColor: colors.wrong,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 5,
    borderWidth: 1.5,
    borderColor: colors.black,
    zIndex: 10,
  },
  friendsBadgeText: {
    color: colors.white,
    fontFamily: "Anton_400Regular",
    fontSize: 10,
    lineHeight: 12,
  },
  searchSection: {
    marginBottom: spacing.md,
    width: "100%",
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
});
