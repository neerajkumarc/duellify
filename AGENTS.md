# Duellify — agent guide

1v1 real-time duel game (Expo: web/native) + Cloudflare Worker backend.
InstantDB is gone — do not reintroduce it. Everything below is the current truth;
read the named file instead of scanning the whole repo.

## Stack

- Client: Expo 54 / RN 0.81 / React 19, expo-router (file routes in `app/`),
  NativeWind + `constants/theme.ts`, Reanimated. Anton font (`app/_layout.tsx`).
- Server: Cloudflare Worker (`worker/src/index.ts`) + D1 (`DB`, migrations in
  `worker/migrations/`) + Durable Objects. Web bundle (`dist/`) served by
  Workers Static Assets from the same Worker.
- Shared pure logic (client + worker imports): `shared/protocol.ts` (WS message
  types — single source of truth), `shared/math.ts`, `shared/flags.ts`,
  `shared/pong.ts`, `shared/tictactoe.ts`.
- Client data layer: `lib/api.ts` (REST, bearer token in AsyncStorage),
  `lib/realtime.ts` (WebSocket clients + reconnect), `lib/username.ts`.

## Map (read only the file you need)

| Area | Where |
|---|---|
| Routes: home, lobby, duel | `app/index.tsx`, `app/lobby/[roomId].tsx`, `app/duel/[roomId].tsx` |
| Screens / modals | `components/screens/*`, `components/modals/*` |
| UI primitives / game pieces | `components/ui/*` (Button, Avatar, BackButton, Tag), `components/game/PongCourt.tsx` |
| Design tokens (single theming source) | `constants/theme.ts` — palette, semantic colors, spacing, fonts, shadows, `overlay()`, `avatarColorHex()`, bundled `theme` export. Never hard-code hex/rgba in components; re-skin by editing this file. |
| Worker router, CORS, asset/SW cache headers | `worker/src/index.ts` |
| REST: profiles, friends, leaderboard, rooms, quiz | `worker/src/routes/*.ts` |
| Auth (HMAC-SHA256 bearer, `worker/src/auth.ts`) | `worker/src/auth.ts`, `worker/src/env.ts` |
| Game room DO (SQLite, authoritative scoring/timers) | `worker/src/durable-objects/DuelRoom.ts` |
| Presence + challenges DO | `worker/src/durable-objects/PresenceHubDO.ts` |
| Quick-match DO | `worker/src/durable-objects/MatchmakerDO.ts` |
| Streak math | `worker/src/utils/streaks.ts` (+ tz offset from client) |

## Commands

```bash
npm start                 # expo dev (web/native)
npm run build:web         # expo export + workbox service worker into dist/
npm run worker:dev        # wrangler dev (full-stack local, :8787)
npm run worker:test       # vitest worker/DO tests
npm run worker:deploy     # wrangler deploy
npm run d1:migrate:local  # / :remote — apply D1 migrations
npx tsc --noEmit          # client tsc (worker excluded)
npx tsc -p worker/tsconfig.json --noEmit   # worker tsc (separate config!)
npm run lint
```

Deploy order: `d1:migrate:remote` → `build:web` → `worker:deploy`.
Secrets (never commit): `AUTH_SECRET`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY` via
`wrangler secret put`; see `.dev.vars.example` / `.env.example`.

## Invariants — do not break (Cloudflare free-plan economics)

1. Static assets must bypass the Worker: `run_worker_first` in `wrangler.jsonc`
   only for `/api/*`, `/ws/*` (+ `/` and `/sw.js`, solely to pin
   `Cache-Control: no-cache` on the SPA shell/service worker — see
   `worker/src/index.ts`). Hashed JS/CSS stays immutable-cacheable.
2. DOs use WebSocket Hibernation (`ctx.acceptWebSocket` + `serializeAttachment`
   + alarms). Never `setInterval` or non-hibernating sockets in a DO — idle
   DOs must cost 0 duration.
3. No polling. Presence/challenges/quick-match ride the presence WebSocket;
   leaderboard/friends are on-demand REST. No heartbeat writes to D1.
4. Server-authoritative games: answers, timing, scoring, win/streak updates
   live in `DuelRoom`/worker only. Quiz `correct_answer` never leaves the DO.
   Clients render countdowns locally from `startedAt`/`endsAt`/`serverTime`.
5. Every D1 `WHERE`/`ORDER BY` must hit an index (`worker/migrations/0001_init.sql`);
   keep queries `LIMIT`-ed; search needs ≥2 chars.
6. `/api/health` is the only unauthenticated probe besides profile creation /
   name check. WS upgrades are token-verified in `worker/src/index.ts` before
   routing to a DO.
7. Service worker: `workbox-config.js` deliberately does NOT precache
   `index.html` (stale-shell bug). Don't "fix" that. Client SW update/reload
   logic lives in `app/_layout.tsx` — reload only on `/`, once per session.

## Conventions

- Ponytail: smallest change that fully works. Delete over abstract; no new
  dep/file unless the existing pattern can't hold it. Match surrounding style.
- New WS message → add to `shared/protocol.ts` first, then both ends.
- New REST endpoint → route file + `worker/src/index.ts` wiring + `lib/api.ts`.
- Anonymous device profiles only (no email/OAuth). Identity = AsyncStorage
  `profileId` + worker-issued HMAC token. Never trust client-sent stats.
- Hooks rules: unconditional, top-level. UI: build from `components/ui/`
  primitives + `constants/theme.ts` tokens (Anton = `fonts.display`); add new
  primitives there instead of copy-pasting styles per screen. Modals must set
  `onRequestClose` (Android back = the modal's dismiss/decline/close action).

## Skills (installed in `.agents/skills/`, locked in `skills-lock.json`)

Load on demand via the skill tool — don't read them preemptively.
Installed (only what this codebase uses): `ponytail` (default coding mode),
`cloudflare` (Worker/D1/DO decisions), `expo-overview` (entry point), then as
needed `expo-router`, `expo-animation` (Reanimated), `expo-design-system`
(NativeWind/theme), `expo-native-ui`, `expo-data-fetching`.
To add/update: `npx skills add <source>`, prune anything the codebase doesn't
use (`rm -rf .agents/skills/<name>` + drop its `skills-lock.json` entry), and
commit `.agents/` + lockfile.

## Verify before done

`tsc --noEmit` (both configs) + `npm run lint` + `npm run worker:test`.
For deploy-affecting changes also `npm run build:web` and check `dist/`.
