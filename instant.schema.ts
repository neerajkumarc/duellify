// Docs: https://www.instantdb.com/docs/modeling-data

import { i } from "@instantdb/react-native";

const _schema = i.schema({
  entities: {
    $files: i.entity({
      path: i.string().unique().indexed(),
      url: i.string(),
    }),
    $users: i.entity({
      email: i.string().unique().indexed().optional(),
      imageURL: i.string().optional(),
      type: i.string().optional(),
    }),
    colors: i.entity({
      value: i.string(),
    }),
    profiles: i.entity({
      name: i.string().indexed(),
      lastActiveAt: i.number().indexed(),
      status: i.string(), // "idle" | "in-lobby" | "in-game"
      avatarColor: i.string(), // "green" | "purple" | "orange" | "yellow" | "blue"
      wins: i.number().optional().indexed(),
      losses: i.number().optional().indexed(),
      streakCount: i.number().optional().indexed(),
      lastGamePlayedAt: i.number().optional(),
      streakDays: i.string().optional(),
    }),
    friendships: i.entity({
      status: i.string(), // "pending" | "accepted"
      createdAt: i.number(),
    }),
    challenges: i.entity({
      status: i.string().indexed(), // "pending" | "accepted" | "declined"
      roomId: i.string(),
      createdAt: i.number().indexed(),
      gameType: i.string().optional(),
    }),
    matchmakingPool: i.entity({
      createdAt: i.number().indexed(),
      roomId: i.string(),
      status: i.string().indexed(), // "waiting" | "matched"
      gameType: i.string().optional(),
    }),
  },
  rooms: {
    duel: {
      presence: i.entity({
        name: i.string(),
        score: i.number(),
        isReady: i.any(),
        currentAnswer: i.any(),
        questionsAnswered: i.number(),
        rematchRequested: i.any(),
        pullCount: i.number().optional(),
        isHost: i.any(),
        gameType: i.string().optional(),
        quizTopic: i.string().optional(),
        questionCount: i.number().optional(),
        isGenerating: i.any().optional(),
        isGeneratingRematch: i.any().optional(),
      }),
      topics: {
        startGame: i.entity({
          startedAt: i.number(),
          rematchCount: i.number().optional(),
          gameType: i.string().optional(),
          quizTopic: i.string().optional(),
          questionCount: i.number().optional(),
          questions: i.any().optional(),
        }),
        gameEvent: i.entity({
          type: i.string(),
        }),
        moreQuestions: i.entity({
          questions: i.any(),
        }),
      },
    },
  },
  links: {
    $usersLinkedPrimaryUser: {
      forward: {
        on: "$users",
        has: "one",
        label: "linkedPrimaryUser",
        onDelete: "cascade",
      },
      reverse: {
        on: "$users",
        has: "many",
        label: "linkedGuestUsers",
      },
    },
    friendshipSender: {
      forward: {
        on: "friendships",
        has: "one",
        label: "sender",
      },
      reverse: {
        on: "profiles",
        has: "many",
        label: "sentFriendships",
      },
    },
    friendshipReceiver: {
      forward: {
        on: "friendships",
        has: "one",
        label: "receiver",
      },
      reverse: {
        on: "profiles",
        has: "many",
        label: "receivedFriendships",
      },
    },
    challengeChallenger: {
      forward: {
        on: "challenges",
        has: "one",
        label: "challenger",
      },
      reverse: {
        on: "profiles",
        has: "many",
        label: "sentChallenges",
      },
    },
    challengeChallenged: {
      forward: {
        on: "challenges",
        has: "one",
        label: "challenged",
      },
      reverse: {
        on: "profiles",
        has: "many",
        label: "receivedChallenges",
      },
    },
    matchmakingHost: {
      forward: {
        on: "matchmakingPool",
        has: "one",
        label: "host",
      },
      reverse: {
        on: "profiles",
        has: "many",
        label: "matchmakingHost",
      },
    },
    matchmakingGuest: {
      forward: {
        on: "matchmakingPool",
        has: "one",
        label: "guest",
      },
      reverse: {
        on: "profiles",
        has: "many",
        label: "matchmakingGuest",
      },
    },
  },
});

// This helps TypeScript display nicer intellisense
type _AppSchema = typeof _schema;
interface AppSchema extends _AppSchema {}
const schema: AppSchema = _schema;

export type { AppSchema };
export default schema;
