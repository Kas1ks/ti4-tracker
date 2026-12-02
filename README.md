# TI4 Tracker

React/Vite TI4 Companion dashboard. Cloud stats/saves go through a Cloudflare Worker so JSONBin keys never ship in the browser bundle.

## Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Vite + local `/api` middleware |
| `npm test` | Vitest unit tests (Node) |
| `npm run test:workers` | Durable Object integration (`GameRoom` / StatsStore in workerd) |
| `npm run test:all` | Unit + DO tests |
| `npm run test:e2e` | Playwright smoke (memory rooms via Vite) |
| `npm run typecheck` | TypeScript check (`game` / `sync` / rooms) |
| `npm run lint` | ESLint |
| `npm run build` | Production bundle |
| `npm run deploy` | Build + Wrangler deploy |

CI runs lint → typecheck → test → build → e2e on `main` and `refactor/vite-from-main`.

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually http://localhost:5173).

Company stats live at `/stats` (react-router). Cloudflare assets use SPA `not_found_handling`, so deep links work after deploy.

### PWA

The app is installable (manifest + custom service worker via `vite-plugin-pwa` `injectManifest` → `src/sw.js`).

- **Production (HTTPS):** Android Chrome can show «Install»; iPhone Safari → Share → Add to Home Screen.
- **Local LAN (`http://192.168…`):** install prompt may be missing (browsers prefer HTTPS); «Add to Home Screen» as a shortcut still works. Full PWA install is best after `npm run deploy`.
- `/api/*` is never cached by the service worker (NetworkOnly).
- **Web Push** (action alerts when the app is backgrounded): needs VAPID keys (below). Android Chrome after install; iOS 16.4+ only from the Home Screen app. Players get a prompt after joining a seat; toggle lives on the mobile console **Стол** tab.

### Local cloud (optional)

1. Copy `.env.example` → `.env.local`
2. Fill `JSONBIN_BIN_ID`, `JSONBIN_MASTER_KEY`, `ADMIN_PIN`, `ROOM_CREATE_SECRET` (no `VITE_` prefix)
3. Optional Web Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto:…). Generate with `npx web-push generate-vapid-keys`.
4. Or use `cloud.local.json`: `{ "binId", "masterKey", "adminPin", "roomCreateSecret", "vapidPublicKey", "vapidPrivateKey", "vapidSubject" }`

Cloud buttons are on by default. Set `VITE_CLOUD_ENABLED=false` only if you want to hide them.

Vite serves `/api/*` via a local middleware that keeps secrets on the Node side.

## Cloudflare Worker deploy

- Build: `npm ci && npm run build`
- **Production** (`ti4-tracker` → `https://ti4-tracker.<account>.workers.dev`): `npm run deploy` (from `main`)
- **Staging / previous build** (`ti4-tracker-dev` → `https://ti4-tracker-dev.<account>.workers.dev`): `npm run deploy:dev`
- First-time split: deploy the *current* prod branch with `deploy:dev` **before** overwriting prod with `main`
- Worker secrets (runtime — via `wrangler secret put` or Worker Bindings / Variables that the Worker can read).  
  For staging use `--env dev`, e.g. `npx wrangler secret put ROOM_CREATE_SECRET --env dev`:
  - `JSONBIN_BIN_ID`
  - `JSONBIN_MASTER_KEY`
  - `ADMIN_PIN`
  - `ROOM_CREATE_SECRET` — required to **create** live rooms (join stays public)
  - `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` — Web Push («нужно действовать»); without them subscribe API returns 503 and the client hides enable
- Remove old `VITE_JSONBIN_*` / `VITE_ADMIN_PIN` / `VITE_ROOM_CREATE_SECRET` from **build** env — they must not appear in `dist/`
- Optional: `VITE_CLOUD_ENABLED=false` only if you want to hide cloud UI
- Do not use `public/_redirects` with `/* /index.html 200` — Workers treats that as an infinite loop

### API

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/health` | Liveness (`ok`, `rooms: memory \| durable-object`) — no secret/config flags |
| POST | `/api/rooms` | Create live room; body `{ state, createSecret }` → `{ roomId, hostKey, state, seq }` |
| POST | `/api/host-unlock` | Verify host secret (solo / local); body `{ createSecret }` → `{ ok: true }` |
| GET | `/api/rooms/:id/snapshot` | Current room state |
| POST | `/api/rooms/:id/actions` | Body `{ action }` — server applies the game reducer |
| GET | `/api/rooms/:id/events` | SSE stream of state updates |
| GET | `/api/push/vapid-public-key` | Public VAPID key for `PushManager.subscribe` |
| POST | `/api/rooms/:id/push/subscribe` | Body `{ sessionToken, subscription }` — store Web Push sub for seat/host |
| POST | `/api/rooms/:id/push/unsubscribe` | Body `{ sessionToken }` — drop sub |
| GET | `/api/stats` | Paginated history (`?limit=&cursor=`) → `{ history, nextCursor, total }` |
| POST | `/api/stats` | Append finished game; body `{ record, createSecret\|writeToken }` (alias: `POST /api/game`) |
| POST | `/api/game` | Same as `/api/stats` → `{ ok: true }` |
| GET | `/api/saves/:code` | Point read of one cloud save (TTL; default 14d) |
| POST | `/api/saves` | Create save → `{ code, expiresAt }` (auth: createSecret \| writeToken) |
| DELETE | `/api/stats/:id` | Body `{ "pin" }` |
| DELETE | `/api/stats` | Clear history; body `{ "pin" }` |

### Live rooms (Phase 6 MVP)

- **Solo** still works on one device via `localStorage`.
- **Create party** and **solo / load save** ask for `ROOM_CREATE_SECRET` (host only). Guests use **Join by code** — no secret.
- **Cloud writes** (`POST /api/stats`, `/api/saves`) also require `createSecret` (same host secret). Deletes still use `ADMIN_PIN`. Seat secrets are **8** Crockford characters (CSPRNG).
- Game actions sync through the server reducer; `TICK` (turn timer) stays local.
- `npm run dev`: rooms are **in-memory** on the Vite process (two tabs work; restart clears rooms). Set `ROOM_CREATE_SECRET` in `.env.local` / `.dev.vars`.
- Production: one Cloudflare **Durable Object** per room (`GAME_ROOMS` in `wrangler.toml`). First deploy applies migration `v1-game-rooms`. Hub listing uses `ROOM_DIRECTORY` (migration `v2-room-directory`).
- Hub **Активные партии** loads `GET /api/rooms` — the global live-room index (all devices), not only this browser’s localStorage. Polls every ~12s while the hub is open.
- Room TTL: each join/action refreshes `lastActivityAt` / `expiresAt` (**48h** idle). After host `RESET_GAME`, grace is **2h**, then the DO alarm wipes storage. Stale memory rooms are dropped on access in dev.

## Security note

Older single-file HTML copies (`legacy.html`, `indexv*.html`) were removed from the repo because they contained hardcoded JSONBin keys. If those files were ever public, **rotate** your JSONBin master key and admin PIN.
