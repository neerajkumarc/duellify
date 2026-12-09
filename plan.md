
# Duellify Migration Plan: InstantDB → Cloudflare Free Plan

No files have been modified. Below is the codebase audit, Cloudflare capability mapping (verified against current Cloudflare Workers, Durable Objects, D1, and Static Assets documentation), target architecture, Free-tier capacity analysis, step-by-step migration milestones, and open questions.

---

## 1. Codebase Audit: All InstantDB Touchpoints

### Configuration, Packages, & Schema
- **Dependencies** ([package.json](file:///Users/neerajkumar/coding/neerajkumarc/duellify/package.json#L18-L19)): `@instantdb/react-native` and `@instantdb/admin`.
- **Environment** ([.env.example](file:///Users/neerajkumar/coding/neerajkumarc/duellify/.env.example#L1-L2)): `EXPO_PUBLIC_INSTANT_APP_ID` and `INSTANT_APP_ADMIN_TOKEN`.
- **Client Initialization** ([lib/db.ts](file:///Users/neerajkumar/coding/neerajkumarc/duellify/lib/db.ts#L1-L7)): Initializes `db` with `schema` and `EXPO_PUBLIC_INSTANT_APP_ID`.
- **Permissions** ([instant.perms.ts](file:///Users/neerajkumar/coding/neerajkumarc/duellify/instant.perms.ts#L1-L24)): Empty (`rules = {}`), meaning default/open access with no server-enforced row or field permissions.
- **Auth**: InstantDB `$users` / `db.useAuth()` is **not used**. Identity is a client-generated `profileId` created via `id()` and persisted in `AsyncStorage` ([app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L186-L201)).
- **Schema Entities & Links** ([instant.schema.ts](file:///Users/neerajkumar/coding/neerajkumarc/duellify/instant.schema.ts#L5-L169)):
  - **Active Entities**:
    - `profiles`: `name` (indexed), `lastActiveAt` (indexed), `status` (`"idle" | "in-lobby" | "in-game"`), `avatarColor`, `wins` (indexed), `losses` (indexed), `streakCount` (indexed), `lastGamePlayedAt`, `streakDays` (comma-separated `YYYY-MM-DD` strings, max 100).
    - `friendships`: `status` (`"pending" | "accepted"`), `createdAt`, linked to `sender` and `receiver` (`profiles`).
    - `challenges`: `status` (`"pending" | "accepted" | "declined"`), `roomId`, `createdAt`, `gameType`, linked to `challenger` and `challenged` (`profiles`).
    - `matchmakingPool`: `createdAt`, `roomId`, `status` (`"waiting" | "matched"`), `gameType`, linked to `host` and `guest` (`profiles`).
  - **Unused Schema Entities/Links**: `$files`, `$users`, `$usersLinkedPrimaryUser`, and `colors` are defined in `instant.schema.ts` but never referenced in `app/`, `components/`, or `lib/`.
  - **Realtime Room (`duel`)**:
    - `presence`: `name`, `score`, `isReady`, `currentAnswer`, `questionsAnswered`, `rematchRequested`, `pullCount`, `isHost`, `gameType`, `quizTopic`, `questionCount`, `isGenerating`, `isGeneratingRematch`.
    - `topics`: `startGame` (used), `moreQuestions` (subscribed/published hook exists in `app/duel/[roomId].tsx` but `publishMoreQuestions` is never called), and `gameEvent` (unused).

### Client Queries (`db.useQuery`), Transactions (`db.transact`), & Rooms

| File | Feature / Hook | What It Does for the Game |
| :--- | :--- | :--- |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L218-L264) | `db.transact` (on load + 10s interval) | Syncs profile on boot and writes `lastActiveAt` every 10 seconds to advertise online presence. |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L276-L286) | `db.useQuery` (`onlineData`) | Live-subscribes to top `onlineLimit` profiles active within the last 120s (filtered client-side to 25s) for the "ONLINE PLAYERS" stories bar. |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L311-L327) | `db.useQuery` (`friendshipData`) | Fetches `myProfile`, `sentFriendships`, and `receivedFriendships` (pending badge count & friends list). |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L336-L346) | `db.useQuery` (`nameCheckData`) | Live case-insensitive (`$ilike`) username uniqueness check while editing name. |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L374-L396) | `db.useQuery` (`challengeData`) | Real-time listener for incoming pending challenges (`IncomingChallengeModal`) and outgoing challenge status (`accepted` → auto-navigate to `/lobby/[roomId]`). |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L403-L416) | `db.useQuery` (`searchProfilesData`) | Substring (`$ilike`) player search on the Friends screen (limit 20). |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L423-L440) | `db.useQuery` (`leaderboardData`) | Paginated leaderboard ordered by `wins desc` where `wins > 0` or `losses > 0`. |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L458-L483) | `db.useQuery` (`myPoolData`, `allPoolsData`) | Quick Match: lists `"waiting"` pools (`< 25s` old, matching `gameType`) and listens for a guest linking to `myPoolId`. |
| [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L363-L756) | `db.transact` (12 call sites) | Initializes `wins`/`losses`, creates/updates profile, creates/claims/deletes `matchmakingPool`, sends/accepts/declines/deletes `friendships` and `challenges`. |
| [app/lobby/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/lobby/%5BroomId%5D.tsx#L60-L96) | `db.transact` | Sets `profile.status` to `"in-lobby"` on mount and `"idle"` on unmount. |
| [app/lobby/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/lobby/%5BroomId%5D.tsx#L98-L167) | `db.room("duel")`, `usePresence`, `startGame` topic | Syncs opponent join state, host `gameType`/`quizTopic`/`questionCount`/`isGenerating`, and broadcasts `startGame` (`startedAt` + AI quiz `questions` fetched from `EXPO_PUBLIC_BACKEND_URL/api/v1/quiz/generate`). |
| [app/duel/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/duel/%5BroomId%5D.tsx#L38-L129) | `db.transact`, `db.useQuery` (`myProfileData`) | Sets `status: "in-game"` / `"idle"`, reads current `wins`/`losses`/`streakDays` to update at match end. |
| [app/duel/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/duel/%5BroomId%5D.tsx#L132-L245) | `usePresence`, `startGame`, `moreQuestions` | Broadcasts each player's self-reported `score`, `questionsAnswered`, `pullCount`, `rematchRequested`, `isGeneratingRematch`; coordinates rematch via `startGame`. |
| [app/duel/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/duel/%5BroomId%5D.tsx#L343-L419) | `db.transact` (match end) | Client computes win/loss/tie and updates its own `wins`, `losses`, `streakCount`, `lastGamePlayedAt`, `streakDays`. |

---

## 2. InstantDB → Cloudflare Feature Mapping

| InstantDB Feature | Cloudflare Equivalent | Direct Equivalent? | Notes & Replacement Design |
| :--- | :--- | :--- | :--- |
| **`db.room("duel", roomId)` (`usePresence` + `useTopicEffect`)** | **Durable Object (`DuelRoom`) + WebSocket Hibernation API** | Yes (better: server-authoritative) | One SQLite-backed DO per `roomId` (`env.DUEL_ROOM.idFromName(roomId)`), using `ctx.acceptWebSocket()` so idle rooms hibernate at 0 duration cost. |
| **`matchmakingPool` table + reactive query** | **Durable Object (`MatchmakerDO`)** | Yes (safer) | Replaces racy client-side pool claiming with atomic server-side queue matching per `gameType` (`math`, `tug`). |
| **Persistent entities (`profiles`, `friendships`)** | **Cloudflare D1 (SQLite)** | Yes | Stores profiles, stats, streaks, and friendships. Indexed on `wins`, `name`, `lastActiveAt`. |
| **Automatic reactive `db.useQuery` syncing** (online players, challenges, friends, leaderboard) | **No direct equivalent** | **No** | Cloudflare D1 has no reactive client push. Split into two patterns:<br>1. **Real-time push (Online Players + Challenges + Quick Match)**: A lightweight **`PresenceHubDO`** using WebSocket Hibernation pushes challenge invites/accepts and broadcasts delta/throttled online roster updates.<br>2. **On-demand REST + client cache (Leaderboard, Friends, Profile Search, Username check)**: Standard `fetch` to Worker `/api/*` endpoints (with focus/tab refresh and debouncing). |
| **10s `lastActiveAt` DB heartbeat** | **WebSocket Hibernation connection state** | **No (must NOT port literally)** | Porting 10s DB writes would exhaust the 100k req/day & 100k D1 writes/day caps. Presence is tracked by active WebSockets on `PresenceHubDO` (`webSocketClose` removes user cleanly; protocol pings are free). |
| **`instant.perms.ts` & client-supplied `profileId`** | **Worker-issued HMAC-signed session token** | Replacement | On profile creation, Worker signs `{ profileId, iat }` with HMAC-SHA256 (`AUTH_SECRET`). Client sends token in `Authorization: Bearer ...` and WS upgrade query/subprotocol. |
| **Frontend hosting (`vercel.json` SPA rewrite)** | **Workers Static Assets** | Yes | Serve Expo web `dist/` with `not_found_handling: "single-page-application"` (Cloudflare's current recommended path over Pages, with unlimited free static requests). |
| **Client-side `id()`** | `crypto.randomUUID()` / server-issued codes | Yes | Server generates room codes & entity IDs. |

---

## 3. Proposed Architecture

```
[Expo Web / Native Client]
   │
   ├── Static Assets (HTML/JS/fonts/SW) ──▶ Cloudflare Workers Static Assets (free, unlimited)
   │
   ├── REST API (/api/profiles, /api/leaderboard, /api/friends, /api/auth)
   │      └──▶ Worker Router ──▶ Cloudflare D1 (SQLite)
   │
   ├── Home Screen WS (/ws/presence?token=...)
   │      └──▶ PresenceHubDO (WebSocket Hibernation + SQLite/memory)
   │             • Online roster push (throttled)
   │             • Direct friend challenges (invite / accept / decline)
   │             • Quick Match handoff to MatchmakerDO
   │
   └── Room WS (/ws/room/:roomId?token=...)
          └──▶ DuelRoom DO (1 SQLite-backed DO per roomId, WebSocket Hibernation + Alarms)
                 • Authoritative state, question generation/fetching, answer validation, timers
                 • On match end: writes final wins/losses/streaks to D1
```

### A. Durable Object Design (`DuelRoom`)
One SQLite-backed Durable Object instance per `roomId` (`env.DUEL_ROOM.idFromName(roomId)`).

**State stored in `DuelRoom` SQLite** (persists across WebSocket hibernation & isolate eviction):
- `room_meta` (single row):
  - `room_id`, `host_profile_id`, `game_type` (`"math" | "tug" | "quiz"`), `phase` (`"lobby" | "countdown" | "playing" | "finished"`)
  - `quiz_topic`, `question_count` (15–30), `seed`, `rematch_count`
  - `started_at`, `ends_at`, `created_at`, `last_activity_at`
- `players` (max 2 rows):
  - `profile_id` (PK), `name`, `avatar_color`, `is_host`, `connected` (`0 | 1`), `disconnected_at`
  - `score`, `streak`, `pull_count`, `questions_answered`, `question_index`, `last_answer_at`, `rematch_state` (`"none" | "requested" | "declined"`)
- `questions` (for `quiz` mode only; `math`/`tug` are computed on demand from `(seed, question_index)`):
  - `idx` (PK), `expression`, `options_json`, `correct_answer` (**never sent to clients before answering**)

Each accepted WebSocket attaches `{ profileId, name }` via `ws.serializeAttachment(...)` and is tagged with `profileId` (`this.ctx.acceptWebSocket(ws, [profileId])`), allowing `this.ctx.getWebSockets(profileId)` lookups after hibernation.

### B. WebSocket Message Protocol (`DuelRoom`)

**Client → Server**
- `join`: `{ type: "join", roleHint?: "host" | "guest", gameType?: "math" | "tug" | "quiz" }` (identity comes from verified token, not payload)
- `config_update`: `{ type: "config_update", quizTopic?: string, questionCount?: number }` (host only, in `lobby`)
- `start_game`: `{ type: "start_game" }` (host only; triggers quiz generation if `quiz`, sets `startedAt = now + 3000`, schedules alarms)
- `answer`: `{ type: "answer", questionIndex: number, selectedOption: number | string }`
- `rematch_request`: `{ type: "rematch_request" }`
- `rematch_decline`: `{ type: "rematch_decline" }`
- `leave`: `{ type: "leave" }`

**Server → Client**
- `room_state`: `{ type: "room_state", roomId, phase, gameType, quizTopic, questionCount, serverTime, startedAt, endsAt, players: [...], currentQuestion?: { index, expression, options } }` (full snapshot on join/reconnect; `serverTime` lets client compute clock skew)
- `player_joined` / `player_presence`: `{ type: "player_presence", players: [...] }`
- `game_starting`: `{ type: "game_starting", phase: "countdown", startedAt, endsAt, gameType, quizTopic, questionCount, serverTime }`
- `question`: `{ type: "question", index, expression, options }` (sent for Q0 at start, and Q `i+1` after Q `i` is answered—**no `answer` field**)
- `answer_result`: `{ type: "answer_result", questionIndex, isCorrect, correctAnswer, pointsDelta, newScore, newStreak, pullCount }` (sent only to answering player)
- `score_update`: `{ type: "score_update", scores: { [profileId]: { score, questionsAnswered, pullCount } }, netRopePosition?: number }` (broadcast to both players)
- `match_end`: `{ type: "match_end", reason: "timeout" | "tug_win" | "quiz_complete" | "forfeit", winnerId: string | null, tied: boolean, finalScores: { ... }, statsUpdated: boolean }`
- `rematch_status`: `{ type: "rematch_status", rematchStates: { [profileId]: "none" | "requested" | "declined" }, isGenerating?: boolean }`
- `error`: `{ type: "error", code: string, message: string }`

### C. Server-Side Validation (Anti-Cheat & Timing)
1. **Hidden Answers**: For `math`/`tug`, the DO runs the exact `generateQuestion(index, seed)` logic from [lib/math.ts](file:///Users/neerajkumar/coding/neerajkumarc/duellify/lib/math.ts#L27-L88) server-side and strips `answer` from `question` payloads. For `quiz`, the DO (not the client) calls the AI quiz generator and stores `correct_answer` in DO SQLite, sending only `{ index, expression, options }`.
2. **Authoritative Timing**:
   - Reject `answer` if `phase !== "playing"`, `now < started_at`, or `now > ends_at + 250` (250ms network grace).
   - Reject duplicate/out-of-order answers (`msg.questionIndex !== player.question_index`).
   - Enforce minimum inter-question interval (`now - player.last_answer_at >= 550` ms, matching the UI's 600ms reveal delay) so automated scripts cannot spam answers.
   - Use DO `alarm()` at `started_at` (transition `countdown → playing` and push Q0 if needed) and at `ends_at` (authoritatively transition to `finished` regardless of client clocks).
3. **Authoritative Scoring & Match Outcome**:
   - Server applies `+10 * streakBonus` (`streak >= 5 ? 3 : streak >= 3 ? 2 : 1`) on correct answers, `max(0, score - 3)` on wrong answers, and updates `pullCount` (`+1` / `max(-15, pullCount - 1)`).
   - Server evaluates Tug win (`abs(netRopePosition) >= 5`) and Quiz completion (both players `questions_answered >= totalQuestions`), broadcasts `match_end`, and executes a single atomic D1 batch to update both players' `wins`, `losses`, `streakCount`, `lastGamePlayedAt`, and `streakDays` (UTC or client-supplied timezone offset validated once). Clients can no longer self-report wins.

### D. Reconnect & Disconnect Handling
- **In-Match Disconnect**: When `webSocketClose` fires during `countdown` or `playing`, DO marks `connected = 0`, `disconnected_at = now`, broadcasts `player_presence`, and **preserves the player's score/progress** (fixing the current `lastOpponentScore` fragility).
- **Reconnect**: Client reconnects to `/ws/room/:roomId` with its signed token and `ExponentialBackoff`. DO verifies `profileId` is one of the 2 room players, closes any stale socket for that `profileId`, sets `connected = 1`, and sends `room_state` with `serverTime`, remaining timer (`endsAt`), opponent's latest score, and the player's current unanswered question.
- **Abandonment & Room Cleanup**:
  - If a player stays disconnected for > 20s during an active match (or both disconnect), an `alarm()` ends the match (awarding win by forfeit if the other player is connected) and writes stats to D1.
  - Inactive/finished rooms schedule a cleanup `alarm()` (e.g., 5 minutes after `match_end` or 15 minutes in an abandoned `lobby`) that calls `this.ctx.storage.deleteAll()` to stay well within the 5 GB storage quota.

### E. Matchmaking & Room Codes
- **Private Rooms / Challenges**: Server generates an 8-character uppercase room code (excluding ambiguous `0/O/1/I`) via `GET/POST /api/rooms` or `PresenceHubDO`. QR codes (`QRCode` in [app/lobby/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/lobby/%5BroomId%5D.tsx#L448)) and share URLs continue working identically with `/lobby/:roomId`.
- **Quick Match (`MatchmakerDO`)**: Single DO keyed by `"global"` (or `"math"` / `"tug"`). Client connects or sends `quick_match_join { gameType }` over `PresenceHubDO`, which forwards via RPC to `MatchmakerDO`. If a waiting player (TTL 25s, `profileId !== self`) exists for that `gameType`, `MatchmakerDO` pops them atomically, generates a `roomId`, and pushes `match_found { roomId, isHost, gameType }` to both players via `PresenceHubDO`. Eliminates the race condition in [app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L610-L621) where two guests could claim the same `matchmakingPool` row.

### F. Persistent Data & Migration (D1 Schema + Export/Import)
- **Cloudflare D1 Tables**:
  - `profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, avatar_color TEXT NOT NULL, wins INTEGER DEFAULT 0, losses INTEGER DEFAULT 0, streak_count INTEGER DEFAULT 0, last_game_played_at INTEGER, streak_days TEXT DEFAULT '', created_at INTEGER NOT NULL, last_active_at INTEGER NOT NULL)`
  - `friendships (id TEXT PRIMARY KEY, sender_id TEXT NOT NULL, receiver_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(sender_id, receiver_id))`
  - Optional `matches (id TEXT PRIMARY KEY, room_id TEXT, game_type TEXT, player1_id TEXT, player2_id TEXT, winner_id TEXT, p1_score INTEGER, p2_score INTEGER, finished_at INTEGER)` for auditability.
- **Data Migration (if keeping existing records)**:
  1. Write a one-off Node script using `@instantdb/admin` (`INSTANT_APP_ADMIN_TOKEN`) to query `{ profiles: {}, friendships: { sender: {}, receiver: {} } }`.
  2. Transform into idempotent SQL `INSERT OR IGNORE` statements preserving exact InstantDB `profile.id` UUIDs (so returning users' `AsyncStorage.getItem("profileId")` still maps to their stats and friends!). Deduplicate any case-insensitive username collisions.
  3. Import via `npx wrangler d1 execute duellify-db --remote --file=migration.sql`.
  4. On first login after cutover, a `/api/auth/claim-legacy` endpoint (rate-limited, temporary) can issue a signed session token for an existing `profileId` stored in `AsyncStorage` (or require a one-time migration window).

---

## 4. Cloudflare Free Plan Limits & Capacity Estimate

Verified Free-plan quotas (reset daily at 00:00 UTC):
- **Workers & Durable Objects Requests**: **100,000 requests/day** (includes HTTP requests, DO RPC, DO alarms, and incoming WebSocket messages billed at **20:1**; outgoing WebSocket messages and protocol pings are **free**).
- **Workers/DO CPU Time**: **10 ms CPU/invocation** (I/O wait like `fetch()` and SQLite/D1 awaits are excluded).
- **Durable Objects Compute Duration**: **13,000 GB-s/day** (at 128 MB / 0.125 GB per DO, that is **104,000 active DO seconds/day**). With the WebSocket Hibernation API, idle DOs incur **0** duration charges even while WebSockets remain open.
- **SQLite Storage (D1 & DO SQLite)**: **5 GB total storage** per account (D1 max 500 MB/DB), **5,000,000 rows read/day**, **100,000 rows written/day**.
- **Workers Static Assets**: **Unlimited free requests** (up to 20,000 files, 25 MiB max per file). Static asset requests do not consume the 100k/day Worker budget unless `run_worker_first` is enabled for those routes.

### Per-Match Budget Calculation (1v1, 60s match)
| Resource | Per Match Estimate | Daily Limit | Max Matches / Day |
| :--- | :--- | :--- | :--- |
| **Worker / DO Requests** | 2 WS upgrades + ~60 incoming WS msgs (`60 ÷ 20 = 3` billed reqs) + 3 alarms + 2 D1 writes = **~10 billed reqs** | 100,000 / day | **~10,000 matches/day** |
| **DO Duration** | Active only during message handlers & alarm execution (~1–2s total active time × 0.125 GB = **~0.25 GB-s**) | 13,000 GB-s / day | **~50,000+ matches/day** |
| **D1 Rows Written** | Update 2 `profiles` rows at match end (+ optional 1 `matches` row) = **2–3 rows** | 100,000 / day | **~33,000–50,000 matches/day** |
| **D1 Rows Read** | Profile lookup (2) + leaderboard/friends queries (~100–500/user session with indexes) | 5,000,000 / day | **~10,000+ sessions/day** |

*Realistic bottleneck*: **100,000 requests/day**, because home-screen browsing (`PresenceHubDO` joins, online list sync, leaderboard/friends REST calls) shares the same 100k pool. Even with heavy home-screen browsing (~30–50 requests/session), the Free plan comfortably supports **~1,500–3,000 full user sessions/matches per day**.

### Critical Budget-Burners to Avoid
1. **Do NOT port the 10s `lastActiveAt` HTTP/D1 heartbeat** ([app/index.tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/index.tsx#L255-L261)): 100 concurrent idle users × 6 writes/min × 1,440 min = **864,000 requests & D1 writes/day**—exhausting the Free tier in under 3 hours. Use `PresenceHubDO` WebSocket Hibernation instead (idle connections cost 0 duration and 0 requests).
2. **Do NOT use `setInterval` or `ws.accept()` inside Durable Objects**: Both disable hibernation and bill continuous wall-clock GB-s while players sit in a lobby or think. Always use `ctx.acceptWebSocket()` + `ctx.storage.setAlarm()`.
3. **Do NOT broadcast per-second timer ticks from the DO**: Send `startedAt` + `endsAt` + `serverTime` once; let the client render the countdown/60s timer locally and use one DO `alarm()` at `endsAt`.
4. **Do NOT put `run_worker_first: true` on all routes**: Only route `/api/*` and `/ws/*` through the Worker script so Expo's static assets (`dist/`) and SPA fallbacks stay free and unlimited.
5. **Do NOT leave unindexed `LIKE '%...%'` leaderboard/search queries**: D1 bills *rows scanned* against the 5M/day limit. Index `profiles(wins DESC)`, `profiles(name COLLATE NOCASE)`, and require `>= 2–3` chars before searching.
6. **Watch the 10 ms CPU limit**: Keep `DuelRoom` handlers lean (JSON parse/stringify + one math generation + SQLite read/write takes < 1 ms CPU). Offload heavy AI quiz generation HTTP calls (`fetch()` I/O wait does not count toward 10 ms CPU) without doing large response transformations in JS.

---

## 5. Step-by-Step Migration Plan

### Milestone 1: Scaffold Cloudflare Worker + Static Asset Hosting
- **Scope**: Add `wrangler.jsonc` configured with Workers Static Assets (`directory: "./dist"`, `not_found_handling: "single-page-application"`, routing `/api/*` and `/ws/*` to Worker), a `/api/health` endpoint, and verify `npm run build:web` output fits under 25 MiB per file.
- **Test**: `npx wrangler dev` serves Expo web locally at `localhost:8787`, deep links like `/lobby/TEST1234` resolve via SPA fallback, and `GET /api/health` returns `200 OK`.
- **Rollback**: Keep Vercel (`vercel.json`) and InstantDB untouched; nothing in the live app points to the Worker yet.

### Milestone 2: D1 Schema, Auth Tokens, & Core REST APIs
- **Scope**: Provision D1 database (`duellify-db`), create SQL migrations (`profiles`, `friendships`), implement HMAC-signed device tokens (`POST /api/profiles`, `PATCH /api/profiles/me`, `GET /api/profiles/check-name`), plus `GET /api/leaderboard`, `GET /api/profiles/search`, and `/api/friends/*`.
- **Test**: Run `wrangler d1 migrations apply --local` and integration tests (Vitest + Miniflare / `@cloudflare/vitest-pool-workers`) covering duplicate usernames, token rejection, pagination, and friendship state transitions.
- **Rollback**: Re-run local D1 reset or drop/recreate D1 tables before any production data exists.

### Milestone 3: `DuelRoom` Durable Object (Math & Tug of War)
- **Scope**: Implement SQLite-backed `DuelRoom` DO with WebSocket Hibernation (`webSocketMessage`, `webSocketClose`, `alarm`), move `lib/math.ts` to shared code, implement server-side answer validation, 600ms rate limit, Tug threshold (`±5`), 60s `endsAt` alarm, rematch flow, reconnect state recovery, and end-of-match D1 stats/streak write.
- **Test**: Automated multi-client WebSocket test script (2 simulated players): verify countdown sync, hidden answers, cheating rejection (stale index / post-timer / rapid-fire), disconnect + reconnect mid-match, rematch seed rotation, and D1 `wins`/`losses`/`streakCount` updates. Verify DO hibernation works (no active `setInterval`).
- **Rollback**: `DuelRoom` is isolated behind `/ws/room/:roomId`; InstantDB `db.room("duel")` remains active until Milestone 5.

### Milestone 4: AI Quiz Integration, `MatchmakerDO`, & `PresenceHubDO`
- **Scope**:
  - Integrate AI quiz generation into the Worker / `DuelRoom` (`quiz` mode keeps answers server-side in DO SQLite).
  - Build `MatchmakerDO` for atomic quick-match pairing (`math`, `tug`).
  - Build `PresenceHubDO` (WebSocket Hibernation) for online players roster and real-time friend challenges (`challenge_send`, `challenge_accept`, `challenge_decline`).
- **Test**: Test simultaneous quick-match joins (verify no double-matching), friend challenge modal round-trip over two browser tabs, and AI quiz match completion when both players finish all `totalQuestions`.
- **Rollback**: Feature-flag or keep endpoints isolated on staging Worker URL until client swap.

### Milestone 5: Client Migration & InstantDB Removal
- **Scope**: Create `lib/api.ts` and `lib/realtime.ts` (WebSocket client with auto-reconnect & heartbeat-free hibernation support). Swap `app/index.tsx`, `app/lobby/[roomId].tsx`, and `app/duel/[roomId].tsx` off `db.useQuery` / `db.transact` / `db.rooms`. Remove `@instantdb/react-native`, `@instantdb/admin`, `instant.schema.ts`, `instant.perms.ts`, and `lib/db.ts`.
- **Test**: End-to-end manual & automated smoke tests across web (and native if applicable): onboarding, profile edit, online players bar, friends search/requests, friend challenge, QR/code room join, all 3 game modes (`math`, `tug`, `quiz`), disconnect/reconnect, rematch, leaderboard, and streak calendar. Run `npx tsc --noEmit` and `npm run lint`.
- **Rollback**: Perform client swap on a dedicated git branch; revert branch or point `EXPO_PUBLIC_BACKEND_URL` back to InstantDB build if any critical regression appears before InstantDB sunset.

### Milestone 6: Data Migration & Production Deployment
- **Scope**: Export existing InstantDB `profiles` and `friendships` via `@instantdb/admin` (if applicable), import to remote D1, deploy Worker + Static Assets via `npx wrangler deploy`, update DNS/custom domain, and monitor Cloudflare Workers & D1 analytics dashboards for request/duration/write budgets.
- **Test**: Verify migrated profile lookup with an existing `profileId` from `AsyncStorage`, run a full live 2-device duel on production URL, and confirm D1 rows written and DO duration stay within projections.
- **Rollback**: Keep InstantDB export snapshot + D1 Time Travel (7-day PITR on Free plan); DNS can point back to Vercel if needed while InstantDB is still online.

---

## 6. Risks, Open Questions, & What I Need From You

### Key Technical Risks
1. **PresenceHubDO Single-Point Scaling**: A single `PresenceHubDO` handles all online home-screen users well up to several hundred concurrent users, but a global broadcast on every connect/disconnect would scale $O(N^2)$ in messages. **Mitigation**: Batch/throttle `online_roster` broadcasts (e.g., max once every 5–10 seconds only if changed, capping payload to 20–50 active users), while keeping direct challenges $O(1)$ targeted to the recipient's tagged WebSocket.
2. **Expo Native WebSocket & Build Details**: `react-native` WebSockets work natively, and `app/index.tsx` uses `@react-native-community/netinfo` + `AsyncStorage`—we must ensure `lib/api.ts` reads `EXPO_PUBLIC_API_URL` cleanly on both web (same-origin) and native builds (absolute `https://` / `wss://` URL).
3. **10 ms CPU Limit on AI Quiz Parsing**: If the DeepSeek AI response is malformed or large, heavy JSON repair/regex loops could approach 10 ms CPU. Keep validation strict and minimal.
4. **Timezone Accuracy for Daily Streaks**: Currently streaks use the client's local date (`new Date()` in [app/duel/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/duel/%5BroomId%5D.tsx#L372-L387)). When moving stat updates to the server, the client should pass its IANA timezone or UTC offset (clamped to `-12..+14` hours) so users aren't penalized at UTC midnight.

### Questions for You (Please Confirm Before We Implement)
1. **Existing InstantDB Data**: Do you have live users/leaderboards/friendships in InstantDB that must be migrated to D1 (which will require `EXPO_PUBLIC_INSTANT_APP_ID` + `INSTANT_APP_ADMIN_TOKEN`), or are we starting with a fresh database?
2. **Existing Quiz Backend (`EXPO_PUBLIC_BACKEND_URL` / `localhost:8787`)**: Notice `localhost:8787` is Wrangler's default port—do you already have a separate Cloudflare Worker (or Node server) powering `/api/v1/quiz/generate` with a DeepSeek key? Should we fold that endpoint into this new Worker?
3. **Target Platforms & Hosting**: Are you deploying web-only to Cloudflare Workers Static Assets (replacing Vercel), or do you also ship iOS/Android native apps (which require an absolute API domain and CORS configuration)?
4. **Auth / Account Recovery**: Currently profiles are completely anonymous (`AsyncStorage` UUID, zero login). Should we keep anonymous device profiles (secured against spoofing via HMAC session tokens), or do you want email/passcode/OAuth login added?
5. **Timer Behavior in `tug` and `quiz` Modes**: In the current [app/duel/[roomId].tsx](file:///Users/neerajkumar/coding/neerajkumarc/duellify/app/duel/%5BroomId%5D.tsx#L287-L305), the 60-second `DUEL_DURATION` timer runs in *all* modes—meaning a 30-question AI Quiz or Tug-of-War ends at 60s even if unfinished. Should we preserve that exact 60s cap for all modes, or only apply it to `math` (and give `quiz`/`tug` a different or no time limit)?