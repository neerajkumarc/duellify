# Duellify Migration Specification: InstantDB → Cloudflare Free Plan (3-Phase Execution Spec)

This specification translates [plan.md](file:///Users/neerajkumar/coding/neerajkumarc/duellify/plan.md) into a concrete, 3-phase engineering spec for migrating Duellify off InstantDB onto **Cloudflare Workers + Static Assets + D1 + Durable Objects (WebSocket Hibernation)** while staying strictly inside the **Cloudflare Free Plan** quotas.

---

## 0. Architectural Decisions & Defaults

Unless explicitly overridden before starting a phase, implementation follows these defaults (corresponding to the open questions in [plan.md](file:///Users/neerajkumar/coding/neerajkumarc/duellify/plan.md#L232-L237)):

| Topic | Default Decision | Configurable / Override Path |
| :--- | :--- | :--- |
| **Account & Identity** | Preserve anonymous device-based `profileId` stored in `AsyncStorage`, secured server-side via Worker-issued HMAC-SHA256 bearer tokens (`AUTH_SECRET`). | Optional temporary `/api/auth/claim-legacy` for migrating existing `AsyncStorage` UUIDs. |
| **Existing InstantDB Data** | Support clean start by default; include an optional idempotent export/import script (`scripts/migrate-instant-to-d1.ts`) using `@instantdb/admin` if migrating live records. | Run migration script in Phase 3 only if `INSTANT_APP_ADMIN_TOKEN` is provided. |
| **AI Quiz Generation** | Fold `/api/v1/quiz/generate` into the Worker (using `DEEPSEEK_API_KEY` secret) and fetch/store answers inside `DuelRoom` DO SQLite so answers are never exposed to clients. | If an external quiz service remains separate via `QUIZ_BACKEND_URL`, `DuelRoom` calls it server-to-server instead of the client calling it. |
| **Target Platforms** | Expo Web served via Cloudflare Workers Static Assets (`dist/`) + same-origin `/api/*` & `/ws/*`; CORS + `EXPO_PUBLIC_API_URL` supported so iOS/Android native builds also work. | Set `CORS_ORIGIN` in `wrangler.jsonc` / env for native or external origins. |
| **Match Timer (`DUEL_DURATION`)** | Preserve `DUEL_DURATION = 60` seconds for `math` and `tug`; for `quiz`, end when both players complete `questionCount` questions **or** at a configurable safety cap (`QUIZ_DURATION = 180`s, or `60`s if strict parity is preferred). | Single constant map `MODE_DURATION_MS` in shared/worker config. |

### Free Plan Guardrails (Enforced Across All 3 Phases)
1. **Zero polling / zero 10s DB heartbeat**: Online presence is tracked solely via `PresenceHubDO` WebSocket Hibernation (`ctx.acceptWebSocket`), never via D1 writes.
2. **Zero `setInterval` / non-hibernating sockets in DOs**: All Durable Objects use `ctx.acceptWebSocket()` + `ws.serializeAttachment()` + `ctx.storage.setAlarm()`.
3. **Client-side countdown rendering**: Server sends `serverTime`, `startedAt`, and `endsAt` once; clients render 1s/100ms countdowns locally.
4. **Static assets bypass Worker**: `wrangler.jsonc` routes only `/api/*` and `/ws/*` to the Worker (`run_worker_first: ["/api/*", "/ws/*"]`), keeping static asset requests unlimited and free.
5. **Indexed D1 queries only**: Every D1 `WHERE` / `ORDER BY` uses an index; username search requires `>= 2` characters (`LIMIT 20`).

---

## Phase 1: Worker Scaffold, Static Assets, D1 Schema, Auth & Core REST APIs

**Maps to:** [plan.md](file:///Users/neerajkumar/coding/neerajkumarc/duellify/plan.md#L189-L197) Milestones 1 & 2.

### 1.1 Objectives
- Set up the Cloudflare Worker runtime and serve the Expo Web SPA (`dist/`) via Workers Static Assets.
- Provision Cloudflare D1 (`duellify-db`) with SQLite migrations for `profiles`, `friendships`, and `matches`.
- Implement HMAC-SHA256 stateless session tokens (`Authorization: Bearer <token>` and `?token=<token>` for WebSockets).
- Implement all non-realtime REST endpoints (`/api/health`, `/api/profiles/*`, `/api/leaderboard`, `/api/friends/*`, `/api/rooms`, `/api/v1/quiz/generate`).
- Ensure `npx tsc --noEmit` stays isolated and clean across both Expo client and Worker TypeScript configs.

### 1.2 Files to Create / Modify
- **Create:**
  - `wrangler.jsonc` — Worker entry, Static Assets config, D1 binding, Durable Object bindings (stubs or Phase 2 classes), `[vars]` / compatibility flags.
  - `worker/tsconfig.json` — TypeScript config targeting `ES2022` with `@cloudflare/workers-types`.
  - `worker/src/index.ts` — Main `fetch` router + CORS + error handling + Durable Object class exports.
  - `worker/src/env.ts` — `Env` interface (`DB`, `DUEL_ROOM`, `PRESENCE_HUB`, `MATCHMAKER`, `AUTH_SECRET`, `DEEPSEEK_API_KEY`, `CORS_ORIGIN`).
  - `worker/src/auth.ts` — Web Crypto HMAC-SHA256 sign/verify (`createToken`, `verifyToken`, `requireAuth` middleware).
  - `worker/src/routes/profiles.ts` — Profile creation, fetch, update, check-name, search, and legacy claim.
  - `worker/src/routes/friends.ts` — List friends/requests, send request, accept/decline/remove friendship.
  - `worker/src/routes/leaderboard.ts` — Paginated leaderboard endpoint.
  - `worker/src/routes/rooms.ts` — Room code generator (`POST /api/rooms`).
  - `worker/src/routes/quiz.ts` — AI quiz generator (`POST /api/v1/quiz/generate` helper reusable by `DuelRoom`).
  - `worker/migrations/0001_init.sql` — Initial D1 tables and indexes.
  - `worker/test/` — Vitest + `@cloudflare/vitest-pool-workers` test suite.
- **Modify:**
  - `tsconfig.json` — Add `"exclude": ["worker", "dist"]` so Expo's `tsc --noEmit` does not conflict with Cloudflare Workers global types.
  - `package.json` — Add devDependencies (`wrangler`, `@cloudflare/workers-types`, `vitest`, `@cloudflare/vitest-pool-workers`) and scripts (`worker:dev`, `worker:deploy`, `worker:test`, `d1:migrate:local`, `d1:migrate:remote`).
  - `.env.example` / `.dev.vars.example` — Document `AUTH_SECRET`, `DEEPSEEK_API_KEY`, `EXPO_PUBLIC_API_URL`.

### 1.3 Detailed Technical Specification

#### A. `wrangler.jsonc` Configuration
- `main`: `"worker/src/index.ts"`
- `compatibility_date`: `"2025-04-01"` (or current Wrangler baseline)
- `assets`:
  - `directory`: `"./dist"`
  - `not_found_handling`: `"single-page-application"`
  - `run_worker_first`: `["/api/*", "/ws/*"]`
- `d1_databases`: binding `"DB"`, `database_name`: `"duellify-db"`, `migrations_dir`: `"worker/migrations"`
- `durable_objects.bindings`: `DUEL_ROOM` (`DuelRoom`), `PRESENCE_HUB` (`PresenceHubDO`), `MATCHMAKER` (`MatchmakerDO`) (stubbed in Phase 1 if deploying incrementally, fully implemented in Phase 2)
- `migrations`: `new_sqlite_classes: ["DuelRoom", "PresenceHubDO", "MatchmakerDO"]`

#### B. D1 Schema (`worker/migrations/0001_init.sql`)
```sql
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  avatar_color TEXT NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  streak_count INTEGER NOT NULL DEFAULT 0,
  last_game_played_at INTEGER,
  streak_days TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profiles_wins_desc
  ON profiles (wins DESC, losses ASC);
CREATE INDEX IF NOT EXISTS idx_profiles_last_active
  ON profiles (last_active_at DESC);

CREATE TABLE IF NOT EXISTS friendships (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  receiver_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at INTEGER NOT NULL,
  UNIQUE (sender_id, receiver_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_sender ON friendships (sender_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_receiver ON friendships (receiver_id, status);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  game_type TEXT NOT NULL,
  player1_id TEXT NOT NULL,
  player2_id TEXT NOT NULL,
  winner_id TEXT,
  p1_score INTEGER NOT NULL,
  p2_score INTEGER NOT NULL,
  reason TEXT NOT NULL,
  finished_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_finished_at ON matches (finished_at DESC);
```

#### C. Session Token Design (`worker/src/auth.ts`)
- Payload: `{ sub: profileId, iat: unixSeconds }`, base64url-encoded, signed with HMAC-SHA256 using `env.AUTH_SECRET` via `crypto.subtle`.
- Verification: constant-time signature check (`crypto.subtle.verify`). Returns `profileId` or `401 Unauthorized`.
- Username normalization: mirror [lib/username.ts](file:///Users/neerajkumar/coding/neerajkumarc/duellify/lib/username.ts) (trim, length bounds, allowed characters) server-side on all create/update calls.

#### D. REST API Endpoints
| Method & Path | Auth | Request / Query | Response / Behavior |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | — | `200 { ok: true, db: true }` (runs `SELECT 1` on D1). |
| `POST /api/profiles` | Public | `{ name, avatarColor }` | Creates profile with `crypto.randomUUID()`, returns `201 { profile, token }`. Returns `409` if `name` collides (`COLLATE NOCASE`). |
| `GET /api/profiles/me` | Bearer | — | Returns `{ profile }` for `auth.profileId`. |
| `PATCH /api/profiles/me` | Bearer | `{ name?, avatarColor? }` | Updates allowed fields only (rejects client attempts to mutate `wins`/`losses`/`streakCount`). Returns `409` on duplicate name. |
| `GET /api/profiles/check-name` | Public | `?name=...&excludeId=...` | Returns `{ available: boolean }` using exact `COLLATE NOCASE` indexed lookup. |
| `GET /api/profiles/search` | Bearer | `?q=...&limit=20` | Requires `q.trim().length >= 2`. Returns matching profiles (excluding self), capped at `20`. |
| `GET /api/leaderboard` | Public | `?limit=20&offset=0` | `WHERE wins > 0 OR losses > 0 ORDER BY wins DESC, losses ASC LIMIT ? OFFSET ?` (`limit <= 50`). Returns `{ entries, hasMore }`. |
| `GET /api/friends` | Bearer | — | Returns `{ friends, incomingRequests, outgoingRequests }` joined with profile summary (`id, name, avatarColor, wins, losses`). |
| `POST /api/friends/request` | Bearer | `{ receiverId }` | Rejects self-friend or duplicate/reverse existing friendship (`409`); inserts `status = 'pending'`. |
| `POST /api/friends/:id/accept` | Bearer | — | Verifies `receiver_id == auth.profileId` and `status == 'pending'`; updates to `'accepted'`. |
| `DELETE /api/friends/:id` | Bearer | — | Verifies `sender_id == auth.profileId OR receiver_id == auth.profileId`; deletes row (handles decline, cancel, and unfriend). |
| `POST /api/rooms` | Bearer | — | Generates 8-char uppercase room code excluding `0/O/1/I`, returns `{ roomId }`. |
| `POST /api/auth/claim-legacy` | Public | `{ profileId }` | *(Optional, gated by `ALLOW_LEGACY_CLAIM=true`)* Issues token for an existing migrated `profileId` if it exists and hasn't been claimed yet. |

### 1.4 Acceptance Criteria & Verification
1. `npm run build:web` generates `./dist` with every asset `< 25 MiB`.
2. `npx wrangler d1 migrations apply duellify-db --local` succeeds cleanly.
3. `npm run worker:test` passes Vitest integration suite covering:
   - Health check (`200 OK`)
   - Profile creation + token issuance + `401` on tampered/missing bearer token
   - Case-insensitive username uniqueness (`409` on `"Alice"` vs `"alice"`)
   - Leaderboard ordering, pagination (`hasMore`), and search minimum-length guard
   - Friendship lifecycle (request → accept → remove; rejecting unauthorized third-party accept/delete)
4. `npx wrangler dev` serves Expo web at `http://localhost:8787`, deep-links like `/lobby/TEST1234` return the SPA shell (`200`), and `/api/health` hits the Worker.
5. `npx tsc --noEmit` (root Expo) and `npx tsc -p worker/tsconfig.json --noEmit` both exit `0`.

### 1.5 Rollback
- Zero impact on live InstantDB/Vercel deployment: client code (`app/`, `components/`, `lib/db.ts`) is untouched in Phase 1.

---

## Phase 2: Real-Time Durable Objects (`DuelRoom`, `MatchmakerDO`, `PresenceHubDO`)

**Maps to:** [plan.md](file:///Users/neerajkumar/coding/neerajkumarc/duellify/plan.md#L199-L210) Milestones 3 & 4.

### 2.1 Objectives
- Move math question generation ([lib/math.ts](file:///Users/neerajkumar/coding/neerajkumarc/duellify/lib/math.ts)) into a pure shared module usable by both client/tests and Worker DOs.
- Build the SQLite-backed `DuelRoom` Durable Object with WebSocket Hibernation, server-authoritative game state, hidden answers, anti-cheat rate/timing validation, disconnect/reconnect recovery, rematch coordination, and atomic D1 stats/streak persistence.
- Build `MatchmakerDO` for atomic Quick Match pairing (`math` and `tug`).
- Build `PresenceHubDO` with WebSocket Hibernation for throttled online player roster broadcasts and real-time direct friend challenges.

### 2.2 Files to Create / Modify
- **Create:**
  - `shared/math.ts` — Pure deterministic `generateQuestion(index, seed)` and `roomIdToSeed(roomId)` (re-exported by `lib/math.ts` for client compatibility).
  - `shared/protocol.ts` — Shared TypeScript types for all WebSocket client↔server messages (`DuelClientMessage`, `DuelServerMessage`, `PresenceClientMessage`, `PresenceServerMessage`).
  - `worker/src/durable-objects/DuelRoom.ts` — SQLite-backed DO implementing `fetch`, `webSocketMessage`, `webSocketClose`, `webSocketError`, `alarm`.
  - `worker/src/durable-objects/MatchmakerDO.ts` — Atomic queue DO per `gameType` with 25s stale entry TTL.
  - `worker/src/durable-objects/PresenceHubDO.ts` — Global presence & challenge router DO with WebSocket Hibernation.
  - `worker/src/utils/streaks.ts` — Pure server-side win/loss/streak/calendar (`streakDays` max 100 entries) calculator supporting client timezone offset (`tzOffsetMinutes` clamped to `[-720, +840]`).
  - `worker/test/duel-room.test.ts` — Automated 2-player WebSocket integration tests.
  - `worker/test/matchmaker-presence.test.ts` — Concurrent Quick Match & Challenge round-trip tests.
- **Modify:**
  - `lib/math.ts` — Re-export from `../shared/math` so there is a single source of truth.
  - `worker/src/index.ts` — Route `/ws/room/:roomId` → `DUEL_ROOM` and `/ws/presence` → `PRESENCE_HUB`, verifying the `?token=` query parameter before calling `stub.fetch(request)` and forwarding verified `{ profileId, name, avatarColor }` headers internally.

### 2.3 Detailed Technical Specification

#### A. `DuelRoom` Durable Object SQLite Schema & Lifecycle
Tables created in `ctx.blockConcurrencyWhile()` inside constructor:
- `room_meta` (1 row):
  `room_id TEXT`, `host_profile_id TEXT`, `game_type TEXT ('math'|'tug'|'quiz')`, `phase TEXT ('lobby'|'countdown'|'playing'|'finished')`, `quiz_topic TEXT`, `question_count INTEGER`, `seed INTEGER`, `rematch_count INTEGER`, `started_at INTEGER`, `ends_at INTEGER`, `created_at INTEGER`, `last_activity_at INTEGER`, `stats_persisted INTEGER DEFAULT 0`
- `players` (max 2 rows):
  `profile_id TEXT PRIMARY KEY`, `name TEXT`, `avatar_color TEXT`, `is_host INTEGER`, `connected INTEGER`, `disconnected_at INTEGER`, `score INTEGER`, `streak INTEGER`, `pull_count INTEGER`, `questions_answered INTEGER`, `question_index INTEGER`, `last_answer_at INTEGER`, `tz_offset_minutes INTEGER`, `rematch_state TEXT ('none'|'requested'|'declined')`
- `questions` (used for `quiz` mode):
  `idx INTEGER PRIMARY KEY`, `expression TEXT`, `options_json TEXT`, `correct_answer TEXT`

**State Machine & Alarms:**
1. **`lobby`**:
   - First verified socket becomes `host` (if `room_meta` doesn't exist yet), second becomes `guest`. Third distinct `profileId` receives `{ type: "error", code: "ROOM_FULL" }` and close `1008`.
   - Same `profileId` reconnecting closes its prior tagged WebSocket (`ctx.getWebSockets(profileId)`) and replaces it seamlessly.
   - Host may send `config_update` (`gameType`, `quizTopic`, `questionCount` clamped `15..30`).
   - Host sends `start_game`:
     - If `game_type === "quiz"`: sets `isGenerating: true` broadcast, fetches questions from DeepSeek (or `QUIZ_BACKEND_URL`) with timeout, stores in `questions` table (server-only `correct_answer`), and falls back/errors cleanly if generation fails.
     - Sets `phase = 'countdown'`, `started_at = now + 3000`, `ends_at = started_at + durationMs`, schedules `alarm()` for `started_at`, broadcasts `game_starting`.
2. **`countdown` → `playing` (`alarm()` at `started_at`)**:
   - Transitions `phase = 'playing'`, schedules `alarm()` for `ends_at`, pushes `question` (`idx = 0`, **no `answer` field**) to both players.
3. **`playing` (`webSocketMessage` `answer`)**:
   - Guards: `phase === 'playing'`, `now >= started_at`, `now <= ends_at + 250`, `msg.questionIndex === player.question_index`, `now - player.last_answer_at >= 550`.
   - Computes/reads answer (`generateQuestion(idx, seed)` for `math`/`tug`, or `questions` table for `quiz`).
   - Updates `score` (`+10 * multiplier` where `streak >= 5 ? 3 : streak >= 3 ? 2 : 1`; wrong = `max(0, score - 3)` and `streak = 0`), `pull_count` (`+1` / `max(-15, pull_count - 1)`), `questions_answered + 1`, `question_index + 1`.
   - Sends private `answer_result` to answering socket; broadcasts `score_update` (and `netRopePosition` for `tug`) to both.
   - Checks immediate end conditions:
     - `tug`: `Math.abs(hostPull - guestPull) >= 5` → end match (`reason: "tug_win"`).
     - `quiz`: both players `questions_answered >= question_count` → end match (`reason: "quiz_complete"`).
   - Otherwise sends next `question` (`question_index`) to that player.
4. **Disconnect / Abandonment**:
   - On `webSocketClose` during `countdown`/`playing`: sets `connected = 0`, `disconnected_at = now`, broadcasts `player_presence` (opponent stays informed without losing score). Schedules an abandonment alarm at `now + 20_000`.
   - If player reconnects before `now + 20_000`, `connected` returns to `1` and `room_state` restores exact `score`, `endsAt`, opponent score, and current unanswered `question`.
   - If still disconnected at `now + 20_000` alarm: ends match (`reason: "forfeit"`, connected player wins; if both disconnected, no stats or tie/abandon per rule).
5. **`finished` & D1 Persistence**:
   - Idempotent via `stats_persisted = 1` flag inside `blockConcurrencyWhile`.
   - Single D1 `batch()` updates both players' `wins`, `losses`, `streak_count`, `last_game_played_at`, `streak_days` (preserving last 100 dates), and inserts a `matches` audit row.
   - Broadcasts `match_end`.
   - **Rematch**: When both players send `rematch_request`, rotates `seed = (seed + 7919) % 2147483647`, resets scores/pulls/indices, increments `rematch_count`, and transitions back to `countdown` (regenerating AI quiz if `quiz` mode).
   - **Cleanup**: Schedules cleanup alarm 5 minutes after `finished` (or 15 minutes in idle `lobby`) calling `this.ctx.storage.deleteAll()`.

#### B. `MatchmakerDO`
- Single global instance (`idFromName("global")`), stores per-mode waiting queue (`math`, `tug`) in DO storage/memory with `25_000` ms TTL.
- Exposes RPC / internal fetch methods `joinQueue({ profileId, name, gameType })` and `leaveQueue({ profileId })`.
- Atomically pops first valid non-expired waiter where `waiter.profileId !== profileId`, generates an 8-char `roomId`, and returns `{ matched: true, roomId, hostId, guestId, gameType }` (or `{ matched: false }`).

#### C. `PresenceHubDO`
- Single global instance (`idFromName("global")`) using WebSocket Hibernation (`ctx.acceptWebSocket(ws, [profileId])`), storing `{ profileId, name, avatarColor, status, connectedAt }` via `ws.serializeAttachment(...)`.
- Handles:
  - `status_update`: updates attachment (`"idle" | "in-lobby" | "in-game"`).
  - `online_roster`: throttled broadcast (dirty flag + `alarm()` at most every `5_000` ms, capped at 30 players) — **zero broadcasts when idle**.
  - `challenge_send { toProfileId, gameType }`: looks up `ctx.getWebSockets(toProfileId)`, generates `roomId` (or awaits accept), pushes `challenge_incoming` directly ($O(1)$).
  - `challenge_respond { challengeId, fromProfileId, accept, gameType }`: on accept, generates `roomId`, notifies both challenger and challenged with `challenge_accepted { roomId, gameType }` (or `challenge_declined`).
  - `quick_match_join { gameType }` / `quick_match_cancel`: calls `MatchmakerDO`, pushes `quick_match_found { roomId, isHost, gameType }` to both players via `ctx.getWebSockets(profileId)`.

### 2.4 Acceptance Criteria & Verification
1. `npm run worker:test` passes all Phase 2 tests:
   - **Anti-cheat**: submitting wrong `questionIndex`, submitting `< 550ms` after previous answer, submitting after `ends_at + 250ms`, or inspecting `question` payload for `answer` all fail/are rejected as specified.
   - **Tug of War**: reaching net rope position `±5` terminates match immediately with `reason: "tug_win"`.
   - **Quiz Mode**: `correct_answer` never appears in `room_state` or `question` payloads; match finishes on both completing `questionCount` or timeout.
   - **Reconnect**: dropping Player 2's WebSocket mid-match and reconnecting within 10s restores `score`, `endsAt`, and current question; staying disconnected > 20s awards forfeit win to Player 1.
   - **D1 Persistence**: `match_end` updates `wins`, `losses`, `streak_count`, and `streak_days` accurately in D1 exactly once (no double-count on reconnect/rematch).
   - **Quick Match concurrency**: 2 simultaneous `quick_match_join` calls pair cleanly into one `roomId`; 3rd player queues without stealing the room.
   - **Challenge flow**: `challenge_send` → `challenge_accept` delivers `roomId` to both sockets.
2. Zero `setInterval` calls exist anywhere in `worker/src/`.

### 2.5 Rollback
- All Phase 2 code lives exclusively in `worker/` and `shared/`. Live Expo app still runs against InstantDB until Phase 3.

---

## Phase 3: Client Migration, InstantDB Removal, Data Migration & Production Cutover

**Maps to:** [plan.md](file:///Users/neerajkumar/coding/neerajkumarc/duellify/plan.md#L212-L221) Milestones 5 & 6.

### 3.1 Objectives
- Build clean client API and WebSocket reconnection layers (`lib/api.ts`, `lib/realtime.ts`).
- Migrate all screens (`app/index.tsx`, `app/lobby/[roomId].tsx`, `app/duel/[roomId].tsx`) and components (`components/screens/*`, `components/modals/*`) off InstantDB onto the Cloudflare Worker REST + WebSocket APIs.
- Remove all InstantDB packages and config (`@instantdb/react-native`, `@instantdb/admin`, `instant.schema.ts`, `instant.perms.ts`, `lib/db.ts`).
- Provide and test the optional InstantDB → D1 data migration script (`scripts/migrate-instant-to-d1.ts`), deploy to Cloudflare (`npx wrangler deploy`), and verify live production traffic & Free-plan usage.

### 3.2 Files to Create / Modify / Delete
- **Create:**
  - `lib/api.ts` — Typed HTTP client wrapping `/api/*` with `Authorization: Bearer <token>` stored in `AsyncStorage` (`authToken`), automatic base URL resolution (same-origin on web when `EXPO_PUBLIC_API_URL` is unset; absolute URL on native).
  - `lib/realtime.ts` — Typed WebSocket managers (`PresenceClient` and `DuelRoomClient`) with exponential backoff reconnect, clock skew offset calculation (`serverTime - Date.now()`), and clean teardown on unmount/background.
  - `scripts/migrate-instant-to-d1.ts` *(optional one-off script, run before removing `@instantdb/admin` if migrating existing records)* — Exports InstantDB `profiles` and `friendships` to idempotent `INSERT OR IGNORE` SQL for `wrangler d1 execute --remote`.
- **Modify:**
  - `app/index.tsx` — Replace `db.useQuery` / `db.transact` / 10s `lastActiveAt` interval with:
    - Boot profile hydration (`GET /api/profiles/me` or `POST /api/profiles`, plus optional `/api/auth/claim-legacy` if upgrading an old `AsyncStorage` `profileId`).
    - `PresenceClient` for online players bar, incoming/outgoing challenges, and Quick Match.
    - REST calls for friends list, debounced username check (`GET /api/profiles/check-name`), debounced player search (`GET /api/profiles/search`), and paginated leaderboard (`GET /api/leaderboard`).
  - `app/lobby/[roomId].tsx` — Replace `db.room("duel")` + `db.transact` with `DuelRoomClient` + `PresenceClient.setStatus("in-lobby")`:
    - Sync host/guest join state, `gameType`, `quizTopic`, `questionCount`, `isGenerating`, and `game_starting` (`startedAt`, `endsAt`).
    - Remove client-side direct fetch to `/api/v1/quiz/generate` (host simply emits `start_game`; server generates and stores answers).
  - `app/duel/[roomId].tsx` — Replace `db.room("duel")` + client-side scoring + client-side `db.transact` win/loss updates with `DuelRoomClient`:
    - Render countdown and 60s timer using `endsAt + clockOffset`.
    - Submit `{ type: "answer", questionIndex, selectedOption }` and animate reveal based on `answer_result`.
    - Render opponent progress and Tug rope position from `score_update`.
    - Render end screen + updated streak from authoritative `match_end`, and coordinate rematch via `rematch_request` / `rematch_decline`.
  - `components/screens/FriendsListScreen.tsx`, `components/screens/LeaderboardScreen.tsx`, `components/screens/StreakScreen.tsx`, `components/modals/UserProfileModal.tsx` — Adapt any InstantDB entity type imports to shared `Profile` / `Friendship` types from `lib/api.ts`.
  - `package.json` — Remove `@instantdb/react-native` and `@instantdb/admin`.
  - `vercel.json` — Remove (or mark deprecated) once Cloudflare deployment is verified.
- **Delete:**
  - `lib/db.ts`
  - `instant.schema.ts`
  - `instant.perms.ts`

### 3.3 Detailed Technical Specification

#### A. Client Auth & Legacy Upgrade Flow (`lib/api.ts` + `app/index.tsx`)
1. On boot, read `profileId` and `authToken` from `AsyncStorage`.
2. If `authToken` exists → `GET /api/profiles/me`:
   - `200`: hydrate profile state.
   - `401` / `404`: clear stale `authToken` and show onboarding (or attempt legacy claim if configured).
3. If no `authToken` and `profileId` exists (upgrading user from InstantDB build) and legacy claim is enabled → `POST /api/auth/claim-legacy` with `{ profileId }`.
4. New user onboarding → `POST /api/profiles { name, avatarColor }` → persist `{ profileId, authToken }`.

#### B. Client Timing & Clock Skew Handling (`lib/realtime.ts`)
- On `room_state` and `game_starting`, compute `clockOffsetMs = msg.serverTime - Date.now()`.
- Compute remaining time in UI as `Math.max(0, Math.ceil((endsAt - (Date.now() + clockOffsetMs)) / 1000))`.
- Ensures devices with skewed local clocks display an accurate countdown synchronized with the `DuelRoom` DO `alarm()`.

#### C. Data Migration Procedure (If Migrating Live Data)
1. Run `npx tsx scripts/migrate-instant-to-d1.ts > migration.sql` using `EXPO_PUBLIC_INSTANT_APP_ID` and `INSTANT_APP_ADMIN_TOKEN`.
2. Inspect `migration.sql` for any case-insensitive username duplicates resolved by suffixing `_<shortId>`.
3. Apply remotely: `npx wrangler d1 execute duellify-db --remote --file=migration.sql`.
4. Verify row counts match InstantDB before removing `@instantdb/admin`.

### 3.4 Acceptance Criteria & Verification
1. **Static checks**:
   - `rg -n "instantdb" app/ components/ lib/ package.json` returns zero matches.
   - `npx tsc --noEmit` exits `0`.
   - `npm run lint` exits `0`.
   - `npm run worker:test` passes all Worker/DO unit & integration tests.
2. **Local Full-Stack E2E (`npm run build:web && npx wrangler dev`)**:
   - Onboarding creates profile in local D1 and persists `authToken`.
   - Online Players bar updates in real time across 2 browser tabs without periodic HTTP polling in the Network tab.
   - Username uniqueness check, profile edit, friend search, friend request accept/decline, and leaderboard pagination all work against D1.
   - Direct friend challenge, QR/room code join, and Quick Match pair 2 tabs into `/lobby/[roomId]`.
   - All 3 modes (`math`, `tug`, `quiz`) complete cleanly, update D1 `wins`/`losses`/`streak_count`/`streak_days`, support mid-game refresh/reconnect, and complete a rematch.
3. **Production Deployment**:
   - Apply remote D1 migrations: `npx wrangler d1 migrations apply duellify-db --remote`.
   - Set secrets: `npx wrangler secret put AUTH_SECRET` and `npx wrangler secret put DEEPSEEK_API_KEY`.
   - Deploy: `npm run build:web && npx wrangler deploy`.
   - Run live 2-device smoke test on `workers.dev` / custom domain and verify Cloudflare Dashboard metrics stay well within Free Plan daily limits (0 unexpected DO duration spikes, static assets served outside Worker invocations).

### 3.5 Rollback
- Execute Phase 3 on a dedicated git branch (e.g. `feat/cloudflare-migration`).
- Keep InstantDB database snapshot (`migration.sql`) and D1 Time Travel (7-day PITR included in Free plan) available.
- If a critical regression occurs during cutover, revert DNS/traffic to the prior Vercel + InstantDB deployment before decommissioning InstantDB.
