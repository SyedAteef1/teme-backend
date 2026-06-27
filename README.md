# DevMatch — Backend

> **"Omegle for tech people."** Real-time 1:1 matching (text + audio + video) for developers,
> filtered by tech stack, role, interests, and region.

See [`DESIGN.md`](./DESIGN.md) for the full architecture and phased roadmap, and
[`DEPLOY.md`](./DEPLOY.md) for step-by-step EC2 deployment.

## Stack

Node.js + TypeScript · NestJS · Socket.IO + Redis · PostgreSQL (Prisma) · coturn (WebRTC) ·
Cloudflare. See DESIGN.md §3.

## Prerequisites

- Node.js ≥ 20
- Docker (for local Postgres + Redis)

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env        # then edit secrets as needed

# 3. Start Postgres + Redis
npm run db:up

# 4. Generate Prisma client + run migrations
npm run prisma:generate
npm run prisma:migrate

# 5. Run the API (dev, hot reload)
npm run start:dev
```

API is served at `http://localhost:3000/api/v1`.

### Health checks

| Endpoint | Purpose |
|----------|---------|
| `GET /api/v1/health/live`  | Liveness (process up) |
| `GET /api/v1/health/ready` | Readiness (Postgres + Redis reachable) |

## Scripts

| Command | Description |
|---------|-------------|
| `npm run start:dev` | Run with hot reload |
| `npm run build` | Compile to `dist/` |
| `npm run lint` | ESLint (autofix) |
| `npm run typecheck` | Type-check without emit |
| `npm test` | Run unit tests |
| `npm run prisma:migrate` | Create/apply dev migration |
| `npm run prisma:studio` | Browse the DB |
| `npm run db:up` / `db:down` | Start/stop Postgres + Redis |

## Project layout

```
src/
  config/        env validation (Zod) + typed config
  common/        shared infra: Redis, pipes, guards
  prisma/        PrismaService + module
  health/        liveness/readiness checks
  auth/          (Phase 1) OAuth + email auth, JWT, guards
  profiles/      (Phase 1) tech stack / role / interests / region
  matchmaking/   (Phase 2) waiting pool + matching worker
  signaling/     (Phase 2/3) Socket.IO gateway, WebRTC signaling
  safety/        (Phase 4) reports, blocks, bans, moderation
prisma/
  schema.prisma  data model (§6 of DESIGN.md)
```

## Auth & profile endpoints (Phase 1)

All under `/api/v1`. Auth uses httpOnly cookies (`access_token`, `refresh_token`).

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /auth/register` | — | Email + password signup (argon2id) |
| `POST /auth/login` | — | Email + password login |
| `POST /auth/refresh` | refresh cookie | Rotate tokens |
| `POST /auth/logout` | refresh cookie | Revoke session |
| `GET /auth/me` | access | Current user |
| `POST /auth/verify-age` | access | 18+ age gate |
| `GET /auth/github` · `/auth/google` | — | Start OAuth |
| `GET /profiles/me` · `PUT /profiles/me` | access | Read/upsert preferences |
| `DELETE /users/me` | access | GDPR account erasure |

## Realtime / matchmaking (Phase 2)

Socket.IO gateway at the server root (same origin as the API). Authenticate by sending the
access token as `auth.token` in the handshake, or rely on the `access_token` cookie. Must be
**age-verified** to queue.

**Client → server**

| Event | Payload | Effect |
|---|---|---|
| `match:find` | — | Queue using your saved profile; matches by region/stack/role/interests |
| `match:cancel` | — | Leave the waiting pool |
| `match:next` | — | Leave current room (partner notified) and re-queue |
| `chat:message` | `{ text }` | Send text to your current partner |

**Server → client**

| Event | Payload |
|---|---|
| `match:waiting` | — |
| `match:found` | `{ roomId, partner }` (partner view — no email/PII) |
| `chat:message` | `{ from, text, at }` |
| `match:partner_left` | `{ roomId, reason }` |
| `match:cancelled` / `error` | — / `{ message }` |

A two-client end-to-end check lives in `scripts/e2e-phase2.mjs` (`npm run test:e2e:phase2`
with the API running).

## WebRTC audio/video (Phase 3)

Media is **peer-to-peer** and encrypted (DTLS-SRTP) — the server only relays signaling.

1. `GET /api/v1/turn/credentials` → `{ iceServers, ttl }` (STUN + **ephemeral** TURN creds).
   Feed `iceServers` straight into the browser's `RTCPeerConnection`.
2. Exchange signaling over the existing socket: emit `webrtc:offer` / `webrtc:answer` /
   `webrtc:ice-candidate`; the partner receives the same events tagged with `from`.
3. Emit `webrtc:connected` `{ relay: boolean }` once connected — feeds the cost metric at
   `GET /api/v1/turn/stats` (P2P vs relay ratio).

**coturn (TURN server):** `npm run turn:up` (Linux/host-net). TURN_SECRET in `.env` must match
coturn's `--static-auth-secret`. On macOS/Windows, deploy coturn on a Linux host/EC2 — see
`docker-compose.yml`. e2e: `npm run test:e2e:phase3`.

## Safety, moderation & ops (Phase 4)

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /reports` | user | Report a user (auto-bans at 3 distinct reporters) |
| `GET /reports?status=` · `PATCH /reports/:id` | admin | Moderation queue + review |
| `POST /blocks` · `GET /blocks` · `DELETE /blocks/:id` | user | Block / list / unblock (enforced in matchmaking) |
| `POST /bans` · `DELETE /bans/:userId` | admin | Manual ban (revokes sessions) / unban |
| `GET /admin/metrics` | admin | Live ops metrics (pool sizes, sessions, reports, P2P:TURN) |

Admins = emails in `ADMIN_EMAILS`. Chat runs through a moderation hook (`ModerationService`)
— a text screen now, with image/NSFW (AWS Rekognition) and toxicity wired behind the same
interface. Sensitive actions are written to the `audit_logs` table. e2e: `npm run test:e2e:phase4`.

## Build status

All phases complete ✅ — Phase 0 (Foundations) · Phase 1 (Accounts & Profiles) ·
Phase 2 (Matchmaking + Text Chat) · Phase 3 (WebRTC A/V) · Phase 4 (Safety & Scale).
See `DESIGN.md §12` for the roadmap. **MVP backend is feature-complete.**
