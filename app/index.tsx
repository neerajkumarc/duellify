import { useState, useEffect, useRef } from "react";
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
import { id } from "@instantdb/react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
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
import { db } from "@/lib/db";
import { generateRandomUsername } from "@/lib/username";
import { colors, layout, spacing } from "../constants/theme";
import { CTAButton } from "../components/Button";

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
  const [avatarColor, setAvatarColor] = useState("green");
  const [joinCode, setJoinCode] = useState("");
  const [screenState, setScreenState] = useState<ScreenState>("choose");
  const [showScanner, setShowScanner] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [selectedGame, setSelectedGame] = useState<"math" | "tug">("math");

  // Game challenge contextual states
  const [cameFromGameSelection, setCameFromGameSelection] = useState(false);
  const [challengeTargetUser, setChallengeTargetUser] = useState<any | null>(null);
  const [showGamePromptModal, setShowGamePromptModal] = useState(false);

  // Social & Matchmaking States
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [showUserModal, setShowUserModal] = useState(false);
  const [isSearchingMatch, setIsSearchingMatch] = useState(false);
  const [myPoolId, setMyPoolId] = useState<string | null>(null);
  const [myPoolRoomId, setMyPoolRoomId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [leaderboardLimit, setLeaderboardLimit] = useState(20);
  const [onlineLimit, setOnlineLimit] = useState(20);
  const [showStreakCelebration, setShowStreakCelebration] = useState(false);
  const [showWelcomeModal, setShowWelcomeModal] = useState(false);
  const [showColorDropdown, setShowColorDropdown] = useState(false);

  useEffect(() => {
    if (screenState === "leaderboard") {
      setLeaderboardLimit(20);
    }
  }, [screenState]);

  useEffect(() => {
    if (screenState === "choose") {
      setOnlineLimit(20);
    }
  }, [screenState]);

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

  const processedChallenges = useRef<Record<string, boolean>>({});
  const processedPools = useRef<Record<string, boolean>>({});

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

  // 1. Initial Load & Auto Profile Assignment
  useEffect(() => {
    const loadProfile = async () => {
      try {
        let storedProfileId = await AsyncStorage.getItem("profileId");
        let storedName = await AsyncStorage.getItem("userName");
        let storedColor = await AsyncStorage.getItem("avatarColor");

        if (!storedProfileId) {
          // New visitor: generate in-memory profile and show welcome wizard to prevent db bloat/DDOS bloating
          const tempProfileId = id();
          const tempName = generateRandomUsername();
          const colorsList = ["green", "purple", "orange", "yellow", "blue"];
          const tempColor = colorsList[Math.floor(Math.random() * colorsList.length)];

          setProfileId(tempProfileId);
          setName(tempName);
          setAvatarColor(tempColor);
          setShowWelcomeModal(true);
        } else {
          // Existing user: sync heartbeat normally
          if (!storedName) {
            storedName = generateRandomUsername();
            await AsyncStorage.setItem("userName", storedName);
          }
          if (!storedColor) {
            const colorsList = ["green", "purple", "orange", "yellow", "blue"];
            storedColor = colorsList[Math.floor(Math.random() * colorsList.length)];
            await AsyncStorage.setItem("avatarColor", storedColor);
          }

          setProfileId(storedProfileId);
          setName(storedName);
          setAvatarColor(storedColor);

          // Sync to database
          db.transact([
            db.tx.profiles[storedProfileId].update({
              name: storedName,
              lastActiveAt: Date.now(),
              status: "idle",
              avatarColor: storedColor,
            }),
          ]);

          if (redirectRoomId) {
            router.replace({
              pathname: "/lobby/[roomId]",
              params: { roomId: redirectRoomId, isHost: "false", gameType: redirectGameType },
            });
          }
        }
      } catch (err) {
        console.error("Error loading profile", err);
      } finally {
        setIsLoaded(true);
      }
    };
    loadProfile();
  }, []);

  // 2. Active Heartbeat (Every 10 seconds updates status & active timestamp)
  useEffect(() => {
    if (!profileId || showWelcomeModal) return;

    // First heartbeat on mount
    db.transact([
      db.tx.profiles[profileId].update({
        lastActiveAt: Date.now(),
        status: screenState === "choose" ? "idle" : "idle", // we will refine status tracking in lobby/duel
      }),
    ]);

    const interval = setInterval(() => {
      db.transact([
        db.tx.profiles[profileId].update({
          lastActiveAt: Date.now(),
        }),
      ]);
    }, 10000);

    return () => clearInterval(interval);
  }, [profileId, showWelcomeModal, screenState]);

  // 3. Database Queries: Online Profiles (Optimized: Updates DB subscription once every 60 seconds to avoid unnecessary reconnects)
  const [onlineThreshold, setOnlineThreshold] = useState(() => Date.now() - 120000);

  useEffect(() => {
    const interval = setInterval(() => {
      setOnlineThreshold(Date.now() - 120000);
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  const { data: onlineData } = db.useQuery({
    profiles: {
      $: {
        where: {
          lastActiveAt: { $gt: onlineThreshold },
        },
        order: { lastActiveAt: "desc" },
        limit: onlineLimit,
      },
    },
  });

  // Local ticker to check online status (lastActiveAt > now - 25000) every 5 seconds in memory, with zero network calls
  const [tickerNow, setTickerNow] = useState(Date.now());

  useEffect(() => {
    const interval = setInterval(() => {
      setTickerNow(Date.now());
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  const [onlineProfiles, setOnlineProfiles] = useState<any[]>([]);

  useEffect(() => {
    if (onlineData?.profiles) {
      setOnlineProfiles(
        onlineData.profiles.filter(
          (p: any) => p.id !== profileId && p.lastActiveAt > tickerNow - 25000
        )
      );
    }
  }, [onlineData, profileId, tickerNow]);

  // 4. Database Queries: Friendships (Sent and Received)
  const { data: friendshipData } = db.useQuery(
    profileId
      ? {
        profiles: {
          $: {
            where: { id: profileId },
          },
          sentFriendships: {
            receiver: {},
          },
          receivedFriendships: {
            sender: {},
          },
        },
      }
      : null
  );

  const myProfile = friendshipData?.profiles?.[0];
  const sentFriendships = myProfile?.sentFriendships || [];
  const receivedFriendships = myProfile?.receivedFriendships || [];
  const pendingCount = receivedFriendships.filter((f: any) => f.status === "pending").length;

  // 4b. Initialize wins/losses to 0 if not present to ensure profile is indexed for leaderboard
  useEffect(() => {
    if (myProfile && profileId) {
      if (myProfile.wins === undefined || myProfile.losses === undefined) {
        db.transact([
          db.tx.profiles[profileId].update({
            wins: myProfile.wins ?? 0,
            losses: myProfile.losses ?? 0,
          }),
        ]);
      }
    }
  }, [myProfile, profileId]);

  // 5. Database Queries: Challenges Listener (Incoming & Outgoing)
  const { data: challengeData } = db.useQuery(
    profileId
      ? {
        profiles: {
          $: {
            where: { id: profileId },
          },
          receivedChallenges: {
            challenger: {},
            $: {
              where: { status: "pending" },
            },
          },
          sentChallenges: {
            challenged: {},
            $: {
              order: { createdAt: "desc" },
            },
          },
        },
      }
      : null
  );

  const incomingChallenge = challengeData?.profiles?.[0]?.receivedChallenges?.[0];
  const activeSentChallenge = challengeData?.profiles?.[0]?.sentChallenges?.[0];
  const isRecentSentChallenge = activeSentChallenge && (Date.now() - activeSentChallenge.createdAt < 120000);

  // Search profiles query
  const { data: searchProfilesData } = db.useQuery(
    debouncedSearchQuery.trim()
      ? {
        profiles: {
          $: {
            where: {
              name: { $ilike: `%${debouncedSearchQuery.trim()}%` },
            },
            limit: 20,
          },
        },
      }
      : null
  );

  const searchResults = (searchProfilesData?.profiles || []).filter(
    (p: any) => p.id !== profileId
  );

  // 5b. Database Queries: Leaderboard (Reactive top players ordered by wins, with pagination)
  const { data: leaderboardData } = db.useQuery(
    screenState === "leaderboard"
      ? {
        profiles: {
          $: {
            where: {
              or: [
                { wins: { $gt: 0 } },
                { losses: { $gt: 0 } }
              ]
            },
            order: { wins: "desc" },
            limit: leaderboardLimit,
          },
        },
      }
      : null
  );

  // 6. Handle Outgoing Challenge Status Changes
  useEffect(() => {
    if (activeSentChallenge && activeSentChallenge.status === "accepted") {
      if (processedChallenges.current[activeSentChallenge.id]) return;
      processedChallenges.current[activeSentChallenge.id] = true;

      router.push({
        pathname: "/lobby/[roomId]",
        params: { roomId: activeSentChallenge.roomId, isHost: "true", gameType: activeSentChallenge.gameType || "math" },
      });
      // Delete challenge record to clear the link
      db.transact([db.tx.challenges[activeSentChallenge.id].delete()]);
    }
  }, [activeSentChallenge, router]);

  // 7. Handle My Matchmaking Pool Status Changes
  const { data: myPoolData } = db.useQuery(
    myPoolId
      ? {
        matchmakingPool: {
          guest: {},
          $: {
            where: { id: myPoolId },
          },
        },
      }
      : null
  );

  const myPool = myPoolData?.matchmakingPool?.[0];

  // 7b. Query for all waiting matchmaking pools reactively to support imperative quick match
  const { data: allPoolsData } = db.useQuery({
    matchmakingPool: {
      host: {},
      $: {
        where: {
          status: "waiting",
        },
      },
    },
  });

  useEffect(() => {
    if (myPool && myPool.status === "matched" && myPool.guest && myPoolRoomId) {
      if (processedPools.current[myPool.id]) return;
      processedPools.current[myPool.id] = true;

      setIsSearchingMatch(false);
      const roomId = myPoolRoomId;
      setMyPoolId(null);
      setMyPoolRoomId(null);

      router.push({
        pathname: "/lobby/[roomId]",
        params: { roomId, isHost: "true", autoStart: "true", gameType: selectedGame },
      });
    }
  }, [myPool, myPoolRoomId, router, selectedGame]);

  // Profile Save (editing username and avatar color)
  const handleSaveName = async () => {
    if (!name.trim()) return;
    try {
      await AsyncStorage.setItem("userName", name.trim());
      await AsyncStorage.setItem("avatarColor", avatarColor);
      if (profileId) {
        db.transact([
          db.tx.profiles[profileId].update({
            name: name.trim(),
            avatarColor: avatarColor,
          }),
        ]);
      }
      setScreenState("choose");
    } catch (err) {
      console.error(err);
    }
  };



  // Welcome profile confirmation
  const handleCreateProfile = async () => {
    if (!name.trim() || !profileId) return;
    try {
      await AsyncStorage.setItem("profileId", profileId);
      await AsyncStorage.setItem("userName", name.trim());
      await AsyncStorage.setItem("avatarColor", avatarColor);

      // Create profile in database atomically
      db.transact([
        db.tx.profiles[profileId].update({
          name: name.trim(),
          lastActiveAt: Date.now(),
          status: "idle",
          avatarColor: avatarColor,
        }),
      ]);

      setShowWelcomeModal(false);

      if (redirectRoomId) {
        router.replace({
          pathname: "/lobby/[roomId]",
          params: { roomId: redirectRoomId, isHost: "false", gameType: redirectGameType },
        });
      }
    } catch (err) {
      console.error("Error creating profile", err);
    }
  };

  const handleCreateRoom = () => {
    const roomId = id().slice(0, 8);
    router.push({
      pathname: "/lobby/[roomId]",
      params: { roomId, isHost: "true", gameType: selectedGame },
    });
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

  // Matchmaking (Quick Match) Logic
  const handleQuickMatch = async () => {
    setIsSearchingMatch(true);
    try {
      // Find waiting pool host !== us
      const pools = allPoolsData?.matchmakingPool || [];

      const activePools = pools.filter(
        (p: any) => p.host?.id !== profileId && p.createdAt > Date.now() - 25000 && p.gameType === selectedGame
      );

      if (activePools.length > 0) {
        // Join the oldest available waiting pool
        const matchPool = activePools[0];
        db.transact([
          db.tx.matchmakingPool[matchPool.id]
            .update({ status: "matched" })
            .link({ guest: profileId }),
        ]);

        setIsSearchingMatch(false);
        router.push({
          pathname: "/lobby/[roomId]",
          params: { roomId: matchPool.roomId, isHost: "false", autoStart: "true", gameType: selectedGame },
        });
      } else {
        // Create matching pool and wait
        const newPoolId = id();
        const newRoomId = id().slice(0, 8);

        db.transact([
          db.tx.matchmakingPool[newPoolId].create({
            status: "waiting",
            roomId: newRoomId,
            createdAt: Date.now(),
            gameType: selectedGame,
          })
            .link({ host: profileId }),
        ]);

        setMyPoolId(newPoolId);
        setMyPoolRoomId(newRoomId);
      }
    } catch (err) {
      console.error(err);
      setIsSearchingMatch(false);
    }
  };

  const handleCancelSearch = () => {
    if (myPoolId) {
      db.transact([db.tx.matchmakingPool[myPoolId].delete()]);
    }
    setMyPoolId(null);
    setMyPoolRoomId(null);
    setIsSearchingMatch(false);
  };

  // Friendship Actions
  const getFriendship = (userId: string) => {
    const sent = sentFriendships.find((f: any) => f.receiver?.id === userId);
    if (sent) return { id: sent.id, status: sent.status, type: "sent" };

    const received = receivedFriendships.find((f: any) => f.sender?.id === userId);
    if (received) return { id: received.id, status: received.status, type: "received" };

    return null;
  };

  const handleFriendAction = (targetUser: any) => {
    const friendState = getFriendship(targetUser.id);

    if (!friendState) {
      // Send friend request
      const fId = id();
      db.transact([
        db.tx.friendships[fId]
          .create({ status: "pending", createdAt: Date.now() })
          .link({ sender: profileId })
          .link({ receiver: targetUser.id }),
      ]);
    } else if (friendState.status === "pending" && friendState.type === "received") {
      // Accept friend request
      db.transact([
        db.tx.friendships[friendState.id].update({ status: "accepted" }),
      ]);
    } else {
      // Remove friend / cancel request
      db.transact([db.tx.friendships[friendState.id].delete()]);
    }
  };

  const handleDeclineFriendRequest = (targetUser: any) => {
    const friendState = getFriendship(targetUser.id);
    if (friendState) {
      db.transact([db.tx.friendships[friendState.id].delete()]);
    }
  };

  // Challenge Action execution helper
  const executeChallenge = (targetUser: any, gameType: "math" | "tug") => {
    setShowUserModal(false);
    setShowGamePromptModal(false);
    setChallengeTargetUser(null);

    const challengeRoomId = id().slice(0, 8);
    const cId = id();

    db.transact([
      db.tx.challenges[cId]
        .create({
          status: "pending",
          roomId: challengeRoomId,
          createdAt: Date.now(),
          gameType: gameType,
        })
        .link({ challenger: profileId })
        .link({ challenged: targetUser.id }),
    ]);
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

  // Accept Challenge
  const handleAcceptChallenge = () => {
    if (!incomingChallenge) return;

    db.transact([
      db.tx.challenges[incomingChallenge.id].update({ status: "accepted" }),
      db.tx.profiles[profileId].update({ status: "in-lobby" }),
    ]);

    router.push({
      pathname: "/lobby/[roomId]",
      params: { roomId: incomingChallenge.roomId, isHost: "false", gameType: incomingChallenge.gameType || "math" },
    });
  };

  // Decline Challenge
  const handleDeclineChallenge = () => {
    if (!incomingChallenge) return;
    db.transact([
      db.tx.challenges[incomingChallenge.id].update({ status: "declined" }),
    ]);
  };

  // Dismiss/Cancel Outgoing Challenge
  const handleDismissSentChallenge = () => {
    if (activeSentChallenge) {
      db.transact([db.tx.challenges[activeSentChallenge.id].delete()]);
    }
  };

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

  const getStatusLabel = (status?: string) => {
    switch (status) {
      case "in-game":
        return "⚔️ IN GAME";
      case "in-lobby":
        return "⏳ IN LOBBY";
      default:
        return "🟢 READY";
    }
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

  // ── Unified rendering based on screenState ──
  return (
    <View style={{ flex: 1, backgroundColor: colors.bgBlack }}>

      {/* 1. Profile & PWA Settings Screen */}
      {screenState === "onboarding" && (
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
                source={require("../assets/images/logo.png")}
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
                </View>

                {/* Right Column: Color Dropdown Select (Just a circle below, in line with input) */}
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
                label="SAVE CHANGES 💾"
                color="green"
                disabled={!name.trim()}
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
      )}

      {/* 2. Choose Duel Screen */}
      {screenState === "choose" && (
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
            {/* Top Row: User Avatar & Username Details (Single Row layout) */}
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

            {/* Bottom Row: Quick Navigation Badges (RANK & FRIENDS side-by-side) */}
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
              source={require("../assets/images/logo.png")}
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
              <View style={[styles.card, { backgroundColor: colors.offwhite, opacity: 0.8, marginBottom: 0 }]}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: spacing.md }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cardTag, { backgroundColor: colors.purple }]}>COMING SOON</Text>
                    <Text style={styles.cardTitle}>CUSTOM TOPIC</Text>
                    <Text style={styles.cardSubtitle}>CREATE AND PLAY CUSTOM TRIVIA DUELS</Text>
                  </View>
                  <Text style={{ fontSize: 48 }}>🎯</Text>
                </View>
              </View>
            </Animated.View>
          </View>
        </ScrollView>
      )}

      {/* 3. Duel Options Screen */}
      {screenState === "duel-options" && (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
          <ScrollView style={{ flex: 1, backgroundColor: colors.bgBlack }} contentContainerStyle={{ paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl, paddingBottom: spacing.xl }}>
            <TouchableOpacity
              onPress={() => {
                setCameFromGameSelection(false);
                setScreenState("choose");
              }}
              style={[styles.backButton, { marginBottom: spacing.md }]}
            >
              <Text style={styles.backButtonText}>← BACK</Text>
            </TouchableOpacity>

            <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.md }}>
              <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
                {selectedGame === "tug" ? "PLAY TUG" : "PLAY MATH"}
              </Text>
              <Text style={[styles.title, { color: selectedGame === "tug" ? colors.orange : colors.purple, fontSize: 48, lineHeight: 48 }]}>
                {selectedGame === "tug" ? "OF WAR 🪢" : "DUEL ⚔️"}
              </Text>
            </Animated.View>

            <Animated.View entering={FadeIn.springify()} style={{ gap: spacing.md }}>
              {/* Quick Match Card */}
              <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md }]}>
                <Text style={styles.cardTag}>AUTOMATED</Text>
                <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>⚡ QUICK MATCH</Text>
                <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14, marginBottom: spacing.md }}>
                  MATCH RANDOMLY WITH ANY ONLINE PLAYER INSTANTLY!
                </Text>
                <CTAButton label="⚡ FIND MATCH" color="green" onPress={handleQuickMatch} />
              </View>

              {/* Friends Duel Card */}
              <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md }]}>
                <Text style={[styles.cardTag, { backgroundColor: colors.purple }]}>SOCIAL</Text>
                <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>👥 DUEL FRIEND</Text>
                <Text style={{ fontFamily: "Anton_400Regular", color: colors.black, fontSize: 14, marginBottom: spacing.md }}>
                  CHALLENGE YOUR FRIENDS OR ACTIVE ONLINE PLAYERS!
                </Text>
                <View style={{ position: "relative", alignSelf: "stretch" }}>
                  <CTAButton
                    label="👥 CHALLENGE FRIEND"
                    color="green"
                    onPress={() => {
                      setCameFromGameSelection(true);
                      setScreenState("friends-list");
                    }}
                  />
                  {pendingCount > 0 && (
                    <View style={styles.friendsCardBadge}>
                      <Text style={styles.friendsBadgeText}>{pendingCount}</Text>
                    </View>
                  )}
                </View>
              </View>

              {/* Custom Room Card */}
              <View style={[styles.card, { backgroundColor: colors.white, padding: spacing.md }]}>
                <Text style={styles.cardTag}>MULTIPLAYER</Text>
                <Text style={[styles.cardTitle, { fontSize: 28, marginBottom: spacing.xs }]}>🔑 CUSTOM ROOM</Text>

                <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
                  <CTAButton label="🎮 CREATE ROOM CODE" color="green" onPress={handleCreateRoom} />

                  <View style={styles.dividerRow}>
                    <View style={styles.dividerLine} />
                    <Text style={styles.dividerText}>OR</Text>
                    <View style={styles.dividerLine} />
                  </View>

                  <CTAButton label="📸 SCAN QR CODE" color="purple" onPress={handleOpenScanner} />

                  <TextInput
                    value={joinCode}
                    onChangeText={setJoinCode}
                    placeholder="ENTER 8-DIGIT ROOM CODE"
                    placeholderTextColor={colors.black + "60"}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    style={styles.joinInput}
                  />

                  <CTAButton
                    label="⚔️ JOIN DUEL"
                    color="green"
                    onPress={handleJoinRoom}
                    disabled={!joinCode.trim()}
                  />
                </View>
              </View>
            </Animated.View>
          </ScrollView>

          {/* QR Scanner Modal */}
          <Modal visible={showScanner} animationType="slide" presentationStyle="fullScreen">
            <View style={styles.scannerContainer}>
              <CameraView
                style={StyleSheet.absoluteFillObject}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
                autofocus="on"
              />
              <View style={styles.scannerOverlay}>
                <View style={styles.overlayTop}>
                  <Text style={styles.scannerTitle}>SCAN ROOM CODE</Text>
                </View>
                <View style={styles.overlayMiddle}>
                  <View style={styles.overlaySide} />
                  <View style={styles.viewfinder}>
                    <View style={[styles.corner, styles.cornerTL]} />
                    <View style={[styles.corner, styles.cornerTR]} />
                    <View style={[styles.corner, styles.cornerBL]} />
                    <View style={[styles.corner, styles.cornerBR]} />
                  </View>
                  <View style={styles.overlaySide} />
                </View>
                <View style={styles.overlayBottom}>
                  <CTAButton label="CANCEL" color="white" variant="filled" onPress={() => setShowScanner(false)} />
                </View>
              </View>
            </View>
          </Modal>
        </KeyboardAvoidingView>
      )}

      {/* 4. Friends & Pending List Screen */}
      {screenState === "friends-list" && (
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
      )}

      {/* 2c. Global Leaderboard Screen */}
      {screenState === "leaderboard" && (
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
          <Animated.View entering={FadeIn.springify()} style={{ marginBottom: spacing.md }}>
            <Text style={[styles.title, { color: colors.white, fontSize: 36, lineHeight: 36 }]}>
              GLOBAL
            </Text>
            <Text style={[styles.title, { color: colors.yellow, fontSize: 48, lineHeight: 48 }]}>
              RANKINGS 🏆
            </Text>
          </Animated.View>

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
              if (isCloseToBottom) {
                const currentCount = leaderboardData?.profiles?.length || 0;
                if (currentCount >= leaderboardLimit) {
                  setLeaderboardLimit((prev) => prev + 20);
                }
              }
            }}
          >
            {(() => {
              const queriedList = leaderboardData?.profiles || [];
              if (queriedList.length === 0 && !myProfile) {
                return (
                  <View style={[styles.emptyFriendsCard, { marginTop: spacing.xl }]}>
                    <Text style={styles.emptyFriendsText}>LOADING LEADERBOARD... ⏳</Text>
                  </View>
                );
              }

              // Build our list of players
              const playersList = [...queriedList];
              const isMeInList = playersList.some((p: any) => p.id === profileId);
              if (myProfile && !isMeInList) {
                playersList.push(myProfile);
              }

              if (playersList.length === 0) {
                return (
                  <View style={[styles.emptyFriendsCard, { marginTop: spacing.xl }]}>
                    <Text style={styles.emptyFriendsText}>NO ACTIVE PLAYERS 🛡️</Text>
                  </View>
                );
              }

              const currentCount = queriedList.length;
              const hasMore = currentCount >= leaderboardLimit;

              return (
                <View style={{ gap: spacing.sm }}>
                  {playersList.map((player: any, index: number) => {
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
                        onPress={() => {
                          setSelectedUser(player);
                          setShowUserModal(true);
                        }}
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
                        <View style={[
                          styles.friendAvatar,
                          { backgroundColor: colors[player.avatarColor as keyof typeof colors] || colors.purple }
                        ]}>
                          <Text style={styles.friendAvatarText}>
                            {player.name.charAt(0).toUpperCase()}
                          </Text>
                        </View>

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
                            {player.wins || 0} WINS - {player.losses || 0} LOSSES {totalMatches > 0 && `(${winRate}% WR)`}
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
                    <View style={{ paddingVertical: spacing.md, alignItems: "center" }}>
                      <ActivityIndicator size="small" color={colors.yellow} />
                      <Text style={{ fontFamily: "Anton_400Regular", color: colors.white + "60", fontSize: 12, marginTop: spacing.xs }}>
                        SCROLL FOR MORE 🏆
                      </Text>
                    </View>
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
      )}

      {/* 2d. Streak Screen with Calendar */}
      {screenState === "streak" && (
        <View style={{ flex: 1, paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
          {/* Back Button (Standard style same as everywhere) */}
          <TouchableOpacity
            onPress={() => setScreenState("choose")}
            activeOpacity={0.7}
            style={[styles.backButton, { marginBottom: spacing.md }]}
          >
            <Text style={styles.backButtonText}>← BACK</Text>
          </TouchableOpacity>

          {/* Title (Centered) */}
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
                {/* Streak Counter Card (Centered Block - Height Tuned to Match Calendar on Desktop) */}
                <Animated.View
                  entering={FadeInDown.delay(100).springify()}
                  style={{
                    backgroundColor: colors.white,
                    borderRadius: layout.borderRadius.xl,
                    paddingVertical: isMobile ? spacing.md : 50, // More compact on mobile, taller on row layout to balance heights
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

                {/* Streak Guidelines Info Card (Scaled Down) */}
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
                {/* Calendar Card (Scaled Down, Small & Centered with Padding) */}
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
      )}

      {/* Streak Celebration Fullscreen Modal */}
      {showStreakCelebration && (
        <Modal visible={true} transparent={true} animationType="fade">
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(10, 10, 10, 0.95)",
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: layout.screenPaddingH,
            }}
          >
            <Animated.View
              entering={zoomInAnimation}
              style={{
                backgroundColor: colors.white,
                borderRadius: layout.borderRadius.xl,
                borderWidth: 4,
                borderColor: colors.orange,
                padding: spacing.xl,
                alignItems: "center",
                width: "100%",
                maxWidth: 340,
                shadowColor: colors.orange,
                shadowOffset: { width: 0, height: 0 },
                shadowOpacity: 1,
                shadowRadius: 20,
                elevation: 10,
              }}
            >
              <Text style={{ fontSize: 120, marginBottom: spacing.md, lineHeight: 120 }}>🔥</Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 44, color: colors.orange, textAlign: "center", lineHeight: 44 }}>
                STREAK ALIVE!
              </Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 24, color: colors.black, textAlign: "center", marginTop: spacing.sm }}>
                {myProfile?.streakCount || 1} {myProfile?.streakCount === 1 ? "DAY" : "DAYS"} IN A ROW
              </Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black + "80", textAlign: "center", marginTop: spacing.md, letterSpacing: 0.5 }}>
                YOU PLAYED YOUR FIRST DUEL OF THE DAY! KEEP UP THE INCREDIBLE PACE! ⚡
              </Text>

              <View style={{ width: "100%", marginTop: spacing.xl }}>
                <CTAButton
                  label="LET'S GO! ⚡"
                  color="orange"
                  onPress={() => setShowStreakCelebration(false)}
                />
              </View>
            </Animated.View>
          </View>
        </Modal>
      )}

      {/* Offline Warning Modal */}
      {!isConnected && (
        <Modal visible={true} transparent={true} animationType="fade">
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(10, 10, 10, 0.96)",
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: layout.screenPaddingH,
            }}
          >
            <Animated.View
              entering={zoomInAnimation}
              style={{
                backgroundColor: colors.white,
                borderRadius: layout.borderRadius.xl,
                borderWidth: 4,
                borderColor: colors.wrong,
                padding: spacing.xl,
                alignItems: "center",
                width: "100%",
                maxWidth: 340,
                shadowColor: colors.wrong,
                shadowOffset: { width: 0, height: 0 },
                shadowOpacity: 1,
                shadowRadius: 20,
                elevation: 10,
              }}
            >
              <Text style={{ fontSize: 100, marginBottom: spacing.md, lineHeight: 100 }}>📶</Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 36, color: colors.wrong, textAlign: "center", lineHeight: 36 }}>
                CONNECTION LOST
              </Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 14, color: colors.black, textAlign: "center", marginTop: spacing.md, lineHeight: 18, letterSpacing: 0.5 }}>
                DUELLIFY IS A REAL-TIME MULTIPLAYER DUELING ARENA. AN ACTIVE INTERNET CONNECTION IS REQUIRED TO DUEL RIVALS! ⚔️
              </Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 11, color: colors.black + "80", textAlign: "center", marginTop: spacing.md }}>
                PLEASE CONNECT TO WIFI OR CELLULAR DATA. THE SCREEN WILL AUTOMATICALLY RECONNECT ONCE DETECTED.
              </Text>

              <View style={{ width: "100%", marginTop: spacing.xl }}>
                <ActivityIndicator size="small" color={colors.wrong} style={{ marginBottom: 4 }} />
                <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.wrong, textAlign: "center", textTransform: "uppercase" }}>
                  WAITING FOR NETWORK RECONNECTION...
                </Text>
              </View>
            </Animated.View>
          </View>
        </Modal>
      )}

      {/* ── WELCOME & DEFAULT PROFILE CREATION MODAL ── */}
      {showWelcomeModal && (
        <Modal visible={true} transparent={true} animationType="fade">
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(10, 10, 10, 0.98)",
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: layout.screenPaddingH,
            }}
          >
            <Animated.View
              entering={zoomInAnimation}
              style={{
                backgroundColor: colors.white,
                borderRadius: layout.borderRadius.xl,
                padding: spacing.xl,
                alignItems: "center",
                width: "100%",
                maxWidth: 360,
              }}
            >
              <Image
                source={require("../assets/images/logo.png")}
                style={{ width: 90, height: 90, marginBottom: spacing.sm }}
                resizeMode="contain"
              />

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 36, color: colors.orange, textAlign: "center", lineHeight: 36 }}>
                WELCOME HERO!
              </Text>

              <Text style={{ fontFamily: "Anton_400Regular", fontSize: 13, color: colors.black + "B0", textAlign: "center", marginTop: spacing.xs, textTransform: "uppercase" }}>
                Ready to enter the Duellify Arena?
              </Text>

              {/* Default Profile Preview Card (Horizontal Layout to prevent high vertical stretch) */}
              <View style={{
                marginVertical: spacing.lg,
                padding: spacing.md,
                backgroundColor: colors.black,
                borderRadius: layout.borderRadius.md,
                borderWidth: 2,
                borderColor: colors.orange,
                flexDirection: "row",
                alignItems: "center",
                alignSelf: "stretch",
                gap: spacing.md,
              }}>
                {/* Left Column: Avatar Initial */}
                <View style={[
                  styles.avatar,
                  {
                    width: 60,
                    height: 60,
                    borderRadius: 30,
                    backgroundColor: colors[avatarColor as keyof typeof colors] || colors.orange,
                  }
                ]}>
                  <Text style={[styles.avatarText, { fontSize: 28 }]}>
                    {name ? name.charAt(0).toUpperCase() : "?"}
                  </Text>
                </View>

                {/* Right Column: Title + Edit Nickname TextInput */}
                <View style={{ flex: 1, alignItems: "flex-start" }}>
                  <Text style={{ fontFamily: "Anton_400Regular", fontSize: 10, color: colors.white + "80", marginBottom: 4, textTransform: "uppercase" }}>
                    YOUR NICKNAME 🛡️
                  </Text>
                  <TextInput
                    value={name}
                    onChangeText={setName}
                    maxLength={15}
                    placeholder="CHOOSE A NICKNAME"
                    placeholderTextColor={colors.white + "40"}
                    style={{
                      backgroundColor: colors.white + "12",
                      borderWidth: 1.5,
                      borderColor: colors.white + "20",
                      borderRadius: 8,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: 8,
                      fontSize: 15,
                      fontFamily: "Anton_400Regular",
                      color: colors.white,
                      width: "100%",
                    }}
                  />
                </View>
              </View>

              <View style={{ width: "100%" }}>
                <CTAButton
                  label="CONTINUE & PLAY ⚔️"
                  color="orange"
                  disabled={!name.trim()}
                  onPress={handleCreateProfile}
                />
              </View>
            </Animated.View>
          </View>
        </Modal>
      )}

      {/* ── GLOBAL OVERLAYS & MODALS ── */}

      {/* 1. Searching Match / Quick Match Overlay */}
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

      {/* 2. Incoming Challenge Overlay Banner */}
      {incomingChallenge && incomingChallenge.challenger && (
        <Modal visible={true} transparent={true} animationType="slide">
          <View style={styles.challengeModalContainer}>
            <View style={styles.challengeCard}>
              <Text style={styles.challengeIcon}>⚔️</Text>
              <Text style={styles.challengeTitle}>DUEL CHALLENGE!</Text>
              <Text style={styles.challengeMsg}>
                <Text style={{ color: colors.orange }}>
                  {incomingChallenge.challenger.name}
                </Text>{" "}
                HAS CHALLENGED YOU TO A FAST-PACED {incomingChallenge.gameType === "tug" ? "MATH TUG OF WAR" : "MATH"} DUEL!
              </Text>
              <View style={{ width: "100%", gap: spacing.sm, marginTop: spacing.md }}>
                <CTAButton label="⚔️ ACCEPT DUEL" color="green" onPress={handleAcceptChallenge} />
                <CTAButton label="DECLINE" color="orange" variant="outline" onPress={handleDeclineChallenge} />
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 2b. Outgoing Challenge Status Overlay Banner */}
      {isRecentSentChallenge && (activeSentChallenge.status === "pending" || activeSentChallenge.status === "declined") && (
        <Modal visible={true} transparent={true} animationType="slide">
          <View style={styles.challengeModalContainer}>
            <View style={[styles.challengeCard, { borderColor: activeSentChallenge.status === "declined" ? colors.wrong : colors.green }]}>
              <Text style={styles.challengeIcon}>
                {activeSentChallenge.status === "declined" ? "❌" : "⏳"}
              </Text>
              <Text style={styles.challengeTitle}>
                {activeSentChallenge.status === "declined" ? "CHALLENGE DECLINED" : "CHALLENGE SENT!"}
              </Text>
              <Text style={styles.challengeMsg}>
                {activeSentChallenge.status === "declined" ? (
                  <>
                    <Text style={{ color: colors.wrong }}>
                      {(activeSentChallenge.challenged?.name || "THE PLAYER")}
                    </Text>{" "}
                    DECLINED YOUR CHALLENGE.
                  </>
                ) : (
                  <>
                    WAITING FOR{" "}
                    <Text style={{ color: colors.orange }}>
                      {(activeSentChallenge.challenged?.name || "THE PLAYER")}
                    </Text>{" "}
                    TO ACCEPT YOUR {activeSentChallenge.gameType === "tug" ? "MATH TUG OF WAR" : "MATH"} CHALLENGE...
                  </>
                )}
              </Text>
              <View style={{ width: "100%", gap: spacing.sm, marginTop: spacing.md }}>
                {activeSentChallenge.status === "declined" ? (
                  <CTAButton label="OK" color="green" onPress={handleDismissSentChallenge} />
                ) : (
                  <CTAButton label="CANCEL CHALLENGE" color="orange" variant="outline" onPress={handleDismissSentChallenge} />
                )}
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 3. Player Detail & Action Modal */}
      <Modal
        visible={showUserModal && selectedUser !== null}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowUserModal(false)}
      >
        <View style={styles.userModalContainer}>
          {selectedUser && (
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

                {/* Right Column: Stats Group (Optimized vertical stack of high-contrast flat badges) */}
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
                  onPress={() => setShowUserModal(false)}
                />
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* 4. Game Selection Prompt Modal */}
      <Modal
        visible={showGamePromptModal && challengeTargetUser !== null}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          setShowGamePromptModal(false);
          setChallengeTargetUser(null);
        }}
      >
        <View style={styles.userModalContainer}>
          {challengeTargetUser && (
            <View style={styles.userModalCard}>
              <Text style={{ fontSize: 48, marginBottom: spacing.sm }}>⚔️</Text>
              <Text style={[styles.userModalName, { textAlign: "center", marginBottom: spacing.xs }]}>
                CHALLENGE {challengeTargetUser.name}
              </Text>
              <Text style={{ fontFamily: "Anton_400Regular", color: colors.black + "80", fontSize: 14, textAlign: "center", marginBottom: spacing.md }}>
                SELECT A GAME FOR YOUR DUEL
              </Text>

              {/* Math Duel Button Card */}
              <TouchableOpacity
                onPress={() => executeChallenge(challengeTargetUser, "math")}
                activeOpacity={0.8}
                style={[styles.gameSelectCard, { borderColor: colors.purple }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.gameSelectTag, { backgroundColor: colors.purple }]}>FAST-PACED</Text>
                  <Text style={styles.gameSelectTitle}>🧮 MATH DUEL</Text>
                  <Text style={styles.gameSelectDesc}>OUTSMART RIVAL IN CALCULATION</Text>
                </View>
              </TouchableOpacity>

              {/* Tug of War Button Card */}
              <TouchableOpacity
                onPress={() => executeChallenge(challengeTargetUser, "tug")}
                activeOpacity={0.8}
                style={[styles.gameSelectCard, { borderColor: colors.orange, marginTop: spacing.sm }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.gameSelectTag, { backgroundColor: colors.orange }]}>RAPID FIRE</Text>
                  <Text style={styles.gameSelectTitle}>🪢 TUG OF WAR</Text>
                  <Text style={styles.gameSelectDesc}>PULL THE ROPE BY SOLVING MATH FASTER</Text>
                </View>
              </TouchableOpacity>

              {/* Cancel button */}
              <View style={{ width: "100%", marginTop: spacing.md }}>
                <CTAButton
                  label="CANCEL"
                  color="black"
                  variant="outline"
                  onPress={() => {
                    setShowGamePromptModal(false);
                    setChallengeTargetUser(null);
                  }}
                />
              </View>
            </View>
          )}
        </View>
      </Modal>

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
