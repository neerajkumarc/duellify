# Duellify

1v1 real-time duel game — Expo (web/Android/iOS) client, Cloudflare Worker backend
(Workers Static Assets + D1 + Durable Objects with WebSocket Hibernation).

Game modes live in `shared/` (`math`, `tug`, `quiz`, `flags`, `pong`, `tictactoe`);
the wire protocol is `shared/protocol.ts`. See `AGENTS.md` for the architecture
map, commands, and Cloudflare free-plan invariants.

```bash
npm start            # Expo dev server
npm run worker:dev   # full-stack local on http://localhost:8787
npm run build:web    # production web build (+ service worker) into dist/
npm run worker:deploy
```

Requires `.env` (`EXPO_PUBLIC_API_URL` for native) and worker secrets
`AUTH_SECRET`, `GROQ_API_KEY`/`DEEPSEEK_API_KEY` — see `.env.example` and
`.dev.vars.example`. Run `npm run d1:migrate:remote` before first deploy.
