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
import { UserProfileModal } from "../components/modals/UserProfileModal";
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
  const [selectedGame, setSelectedGame] = useState<"math" | "tug" | "quiz">("math");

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
  const [isNameEdited, setIsNameEdited] = useState(false);

  useEffect(() => {
    setIsNameEdited(false);
  }, [screenState, showWelcomeModal]);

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

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedName(name);
    }, 300);

    return () => {
      clearTimeout(handler);
    };
  }, [name]);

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

  // 4c. Active query to check username uniqueness reactively (debounced to avoid heavy database query churn)
  const nameToCheck = debouncedName.trim();
  const { data: nameCheckData } = db.useQuery(
    nameToCheck.length >= 3
      ? {
          profiles: {
            $: {
              where: { name: { $ilike: nameToCheck } },
            },
          },
        }
      : null
  );

  const isUsernameTaken = !!(
    isNameEdited &&
    nameToCheck.length >= 3 &&
    name.trim().toLowerCase() === nameToCheck.toLowerCase() &&
    name.trim().toLowerCase() !== myProfile?.name?.trim().toLowerCase() &&
    nameCheckData?.profiles &&
    nameCheckData.profiles.some(
      (p) => p.name.toLowerCase() === nameToCheck.toLowerCase() && p.id !== profileId
    )
  );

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
      setIsNameEdited(false);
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
      setIsNameEdited(false);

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
    if (selectedGame === "quiz") return;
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
  const executeChallenge = (targetUser: any, gameType: "math" | "tug" | "quiz") => {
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
      />

      <ChooseScreen
        visible={screenState === "choose"}
        name={name}
        avatarColor={avatarColor}
        myProfile={myProfile}
        pendingCount={pendingCount}
        onlineProfiles={onlineProfiles}
        onlineData={onlineData}
        onlineLimit={onlineLimit}
        setOnlineLimit={setOnlineLimit}
        setSelectedGame={setSelectedGame}
        setSelectedUser={setSelectedUser}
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
        getFriendship={getFriendship}
        handleFriendAction={handleFriendAction}
        handleDeclineFriendRequest={handleDeclineFriendRequest}
        handleChallengeUser={handleChallengeUser}
        setSelectedUser={setSelectedUser}
        setShowUserModal={setShowUserModal}
        setScreenState={setScreenState}
        sentFriendships={sentFriendships}
        receivedFriendships={receivedFriendships}
      />

      <LeaderboardScreen
        visible={screenState === "leaderboard"}
        leaderboardData={leaderboardData}
        leaderboardLimit={leaderboardLimit}
        setLeaderboardLimit={setLeaderboardLimit}
        profileId={profileId}
        myProfile={myProfile}
        setSelectedUser={setSelectedUser}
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
        visible={!!(incomingChallenge && incomingChallenge.challenger)}
        challengerName={incomingChallenge?.challenger?.name || ""}
        gameType={incomingChallenge?.gameType}
        onAccept={handleAcceptChallenge}
        onDecline={handleDeclineChallenge}
      />

      <OutgoingChallengeModal
        visible={!!(isRecentSentChallenge && activeSentChallenge && (activeSentChallenge.status === "pending" || activeSentChallenge.status === "declined"))}
        status={activeSentChallenge?.status}
        challengedName={activeSentChallenge?.challenged?.name || ""}
        gameType={activeSentChallenge?.gameType}
        onDismiss={handleDismissSentChallenge}
      />

      <GameTypePromptModal
        visible={showGamePromptModal && challengeTargetUser !== null}
        targetUser={challengeTargetUser}
        onSelectGame={(gameType) => executeChallenge(challengeTargetUser, gameType)}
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
