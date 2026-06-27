# DevMatch — Backend Design Document

> **"Omegle for tech people."** A real-time platform where developers, engineers, and tech
> folks get randomly matched with other tech people to talk, hang out, and network —
> filtered by their **tech stack**, **role**, **interests**, and **region**.

**Status:** Draft v1 · **Owner:** isha.j@contravault.com · **Last updated:** 2026-06-21

---

## 1. Product Summary

DevMatch pairs two tech people in real time for a 1:1 conversation. Communication supports
**text chat + audio + video** (WebRTC). Users sign in with lightweight accounts so their
preferences persist. Either party can hit **"Next"** to leave and get re-matched, Omegle-style.

### 1.1 Core Requirements (from product owner)

| # | Requirement | Decision |
|---|-------------|----------|
| R1 | Communication mode | **Text + Audio + Video** (WebRTC P2P media) |
| R2 | Identity | **Lightweight accounts** (OAuth + email), preferences persist |
| R3 | Matching dimensions | **Tech stack, Role, Interested-in, Region** |
| R4 | Backend quality | **Solid, production-grade, horizontally scalable** |
| R5 | Security & compliance | **Built-in from Phase 1** (auth, abuse, privacy, safety) |
| R6 | Scale target | **Medium** — tens of thousands concurrent users |
| R7 | Budget | **$100 AWS credits + free tiers**; cost-aware everywhere |
| R8 | Speed | Ship fast; deliver a usable product mid-build (text first) |

### 1.2 Non-Goals (for now)

- Group rooms / multi-party calls (1:1 only in v1).
- Mobile native apps (web-first; APIs stay client-agnostic so apps can come later).
- Persistent chat history / DMs between users after a session ends.
- Payments / monetization.

---

## 2. Key Constraints & Risks

### 2.1 Cost reality
- AWS data **egress ≈ $0.09/GB**. WebRTC keeps most media **peer-to-peer** (server never
  sees it), but **~15–20%** of connections require a **TURN relay**, where media flows through
  our server and burns egress.
- At true "tens of thousands concurrent video calls," relayed bandwidth costs **thousands/month**,
  not $100. **Mitigation:** architect for medium scale, deploy lean, keep DB/Redis on free tiers,
  spend AWS credits only on compute, prefer P2P, cap TURN bitrate. See [§11 Cost Plan](#11-cost-plan).

### 2.2 Legal / safety reality (highest risk)
- The original Omegle shut down after **child-safety lawsuits**. An anonymous-ish stranger
  video product carries serious liability.
- **Age verification (18+), reporting, blocking, and moderation are core Phase 1/4 features**,
  not afterthoughts. See [§9 Safety & Compliance](#9-safety-trust--compliance).

### 2.3 Technical risks
| Risk | Mitigation |
|------|-----------|
| WebSocket scaling across nodes | Socket.IO + Redis adapter (pub/sub fan-out) |
| NAT traversal failures | Self-hosted coturn TURN + STUN fallback |
| "Next"-spam / connection floods | Redis token-bucket rate limiting |
| Matchmaking starvation (thin pools) | Region bucketing + progressive filter relaxation |
| Abuse / harassment | Report→ban pipeline + rate limits + (Phase 4) AI moderation |

---

## 3. Technology Stack

| Layer | Choice | Rationale |
|-------|--------|-----------|
| Language | **Node.js + TypeScript** | Best WebSocket/WebRTC ecosystem, fast to build, easy hiring |
| API framework | **NestJS** (REST + WS gateways) | DI, guards, structure for a real-time codebase |
| Realtime/signaling | **Socket.IO + Redis adapter** | Horizontal scaling of sockets across nodes |
| Database | **PostgreSQL** (Supabase free → AWS RDS) | Relational: users, profiles, reports, bans |
| Cache/queue/presence | **Redis** (Upstash free → ElastiCache) | Match queue, presence, sessions, rate limits |
| ORM + validation | **Prisma + Zod** | Type-safe DB + runtime payload validation |
| NAT traversal | **coturn** (self-hosted on EC2) | TURN/STUN; cheaper than Twilio (~$0.40/GB) |
| Edge/security | **Cloudflare (free)** | DDoS, WAF, TLS, hides origin IP |
| Auth | **GitHub + Google OAuth + email** | Tech audience → GitHub login is a natural fit |
| Secrets | **AWS Secrets Manager** / env | No secrets in code; least-privilege IAM |
| Container/deploy | **Docker** + EC2 (→ ECS/Fargate later) | Portable, simple to start |
| Observability | **pino logs + Prometheus/Grafana** | Metrics, structured logs, health checks |

> **Why not Go?** Go wins on raw connection count, but Node ships this product faster and
> Socket.IO+Redis comfortably covers the target. The hot signaling path can be ported to Go later.

---

## 4. High-Level Architecture

```
                          ┌─────────────────┐
   Browser (WebRTC) ────► │   Cloudflare     │  TLS · WAF · DDoS · rate-limit
                          └────────┬─────────┘
                                   │
                 ┌─────────────────┼──────────────────┐
                 ▼                 ▼                   ▼
         ┌──────────────┐  ┌──────────────┐    ┌──────────────┐
         │  API service │  │  Signaling   │    │   coturn     │
         │ (NestJS REST)│  │ (Socket.IO)  │    │ (TURN/STUN)  │
         │ auth/profile │  │ match + WebRTC│    │ ephemeral    │
         │ reports/bans │  │ signaling    │    │ creds (HMAC) │
         └──────┬───────┘  └──────┬───────┘    └──────────────┘
                │                 │
         ┌──────▼──────┐   ┌──────▼──────┐
         │ PostgreSQL  │   │   Redis     │
         │ users,      │   │ match queue,│
         │ profiles,   │   │ presence,   │
         │ reports,bans│   │ rate limits │
         └─────────────┘   └─────────────┘

   Audio/video flows PEER-TO-PEER (encrypted DTLS-SRTP) directly browser↔browser.
   Only relays through coturn when NAT blocks a direct connection.
```

**Core insight:** servers handle **matchmaking + signaling only** (tiny text payloads: SDP/ICE).
The heavy media stream goes **directly browser-to-browser**, encrypted — that's what makes
this affordable.

---

## 5. Service Decomposition

Start as a **modular monolith** (one NestJS app, clear module boundaries), split into separate
deployables only when load demands it.

| Module | Responsibility |
|--------|----------------|
| `auth` | OAuth/email login, JWT issue/refresh, session, age gate |
| `users` | Account lifecycle, deletion (GDPR) |
| `profiles` | Tech stack, role, interests, region; preference editing |
| `matchmaking` | Waiting pool, matching worker, room creation, "Next" |
| `signaling` | Socket.IO gateway: WebRTC offer/answer/ICE + text chat relay |
| `turn` | Ephemeral TURN credential minting (time-limited HMAC) |
| `safety` | Reports, blocks, bans, moderation hooks |
| `rate-limit` | Shared Redis token-bucket guard |
| `observability` | Health, metrics, structured logging, audit log |

---

## 6. Data Model (PostgreSQL via Prisma)

```
User
  id              uuid pk
  email           text unique
  oauth_provider  enum(github, google, email)
  oauth_id        text
  password_hash   text?            -- argon2id, only for email signups
  age_verified    bool default false
  is_banned       bool default false
  created_at      timestamptz
  deleted_at      timestamptz?     -- soft delete for GDPR

Profile
  user_id         uuid fk -> User (1:1)
  display_name    text
  tech_stack      text[]           -- e.g. {typescript, react, postgres}
  role            enum(frontend, backend, fullstack, devops, ml, mobile, design, student, other)
  interested_in   text[]           -- topics/intent: {networking, pair-programming, mentoring, casual}
  region          text             -- ISO region/continent bucket for latency
  languages       text[]           -- spoken languages
  updated_at      timestamptz

Session                            -- a completed match (for safety/audit, NOT chat content)
  id              uuid pk
  user_a          uuid fk
  user_b          uuid fk
  started_at      timestamptz
  ended_at        timestamptz?
  end_reason      enum(next, disconnect, reported, banned)

Report
  id              uuid pk
  reporter_id     uuid fk
  reported_id     uuid fk
  session_id      uuid fk?
  reason          enum(harassment, nsfw, spam, underage, other)
  details         text?
  status          enum(open, reviewed, actioned, dismissed)
  created_at      timestamptz

Block
  blocker_id      uuid fk          -- composite pk (blocker_id, blocked_id)
  blocked_id      uuid fk
  created_at      timestamptz

Ban
  id              uuid pk
  user_id         uuid fk
  reason          text
  issued_by       enum(auto, admin)
  expires_at      timestamptz?     -- null = permanent
  created_at      timestamptz

AuditLog
  id, actor_id, action, target, metadata jsonb, created_at
```

> **We do NOT persist chat/audio/video content.** Only metadata needed for safety, abuse
> handling, and matching. This is a deliberate privacy + cost decision.

### Redis structures (ephemeral)
- `pool:{region}` — sorted set of users waiting to match
- `presence:{userId}` — online/in-call status + TTL heartbeat
- `room:{roomId}` — match state, participants, TURN creds ref
- `ratelimit:{userId}:{action}` — token bucket counters
- `recent:{userId}` — recently matched partners (avoid immediate repeats)

---

## 7. Matchmaking Engine

The product's heart. Goal: fast, fair, region-aware pairing with good preference overlap.

### 7.1 Flow
1. User clicks **"Find someone"** → client sends preferences over WebSocket.
2. Server validates, checks not-banned, adds user to **`pool:{region}`** in Redis with attribute tags.
3. **Matching worker** continuously scans the pool and scores candidate pairs.
4. On a match → create **`room:{roomId}`**, mint **ephemeral TURN creds**, notify both clients,
   begin WebRTC signaling handshake.
5. **"Next"** / disconnect → tear down room, re-enter both users into the pool (with cooldown
   to avoid re-matching the same pair immediately).

### 7.2 Scoring
- **Hard filters (must pass):**
  - Same/compatible **region bucket** (latency).
  - **`interested_in`** intent overlap (e.g. both want "pair-programming").
  - Not in each other's **Block** list; not **recently matched**; not banned.
- **Soft score (rank candidates):**
  - Overlapping **tech_stack** (weighted by overlap size).
  - **Complementary or matching role** (configurable: frontend↔backend, or same-role).
  - Shared **interests** and **languages**.
- **Progressive relaxation:** if a user waits > N seconds (thin pool), gradually loosen soft
  constraints, then widen the region bucket — so nobody starves.

### 7.3 v1 algorithm
Greedy **best-match within region buckets** (simple, fast, good enough), with clean interfaces
so it can be upgraded to vector/embedding-based similarity later. Redis sets/ZSETs keep it
O(small) and horizontally scalable.

---

## 8. Realtime Signaling & WebRTC

- **Socket.IO gateway** (authenticated via JWT on connect) carries:
  - matchmaking events (`find`, `matched`, `next`, `cancel`),
  - **text chat** messages,
  - **WebRTC signaling**: SDP `offer`/`answer`, `ice-candidate` relay.
- **Media path:** browser ↔ browser, encrypted **DTLS-SRTP**. Server never touches media on
  the P2P path.
- **STUN** for public-IP discovery; **TURN (coturn)** relay only when direct P2P fails.
- **Ephemeral TURN credentials:** time-limited HMAC username/password minted per session
  (REST-style coturn auth) — **never static secrets in the client**.
- Connection lifecycle: heartbeats + presence TTL; clean teardown on `next`/disconnect.

---

## 9. Safety, Trust & Compliance

> Treated as a first-class subsystem because of this product category's legal exposure.

### 9.1 Authentication & Authorization
- OAuth (GitHub/Google) + email. Email passwords hashed with **argon2id**.
- Short-lived **JWT access tokens** + rotating **refresh tokens** in **httpOnly, Secure,
  SameSite=strict** cookies.
- NestJS **guards** on every protected REST route **and** on WebSocket connection/events.

### 9.2 Transport & media security
- TLS everywhere (Cloudflare), **WSS** for sockets, WebRTC media auto-encrypted (DTLS-SRTP).
- Strict **CORS** allow-list, security headers via **helmet**, **CSP**.

### 9.3 Abuse / DoS prevention
- **Rate limiting** (Redis token bucket) per-IP and per-user on: match requests, signaling
  events, reports, "Next" spam, login attempts.
- **Cloudflare WAF + bot mitigation**; origin IP hidden.

### 9.4 Input & data integrity
- **Zod** validation on every REST + socket payload. **Prisma** parameterized queries (no SQLi).
- Output encoding; no reflected user input without sanitization.

### 9.5 Privacy & legal
- **Age gate / 18+ verification** — required before matching (video w/ strangers).
- **Report + Block + Ban pipeline** (DB-backed with evidence: who/when/why/session).
- **Moderation:** Phase 1 = reporting + manual ban tools + auto-ban on report threshold;
  **Phase 4** = AI moderation (AWS Rekognition NSFW frame sampling and/or open-source) +
  text toxicity checks.
- **GDPR:** data minimization (no chat content stored), consent capture, **account + data
  deletion endpoint**, privacy policy + ToS, region-aware data handling.
- **Secrets** in AWS Secrets Manager / env; least-privilege IAM.
- **Audit logging** on auth, bans, reports, admin actions.

### 9.6 Security checklist (Definition of Done per phase)
- [ ] All inputs validated (Zod) · [ ] All routes/sockets guarded · [ ] Rate limits in place
- [ ] Secrets externalized · [ ] TLS/WSS enforced · [ ] CORS locked · [ ] helmet/CSP on
- [ ] Audit log writes on sensitive actions · [ ] Dependency scan (npm audit) clean
- [ ] No PII in logs · [ ] Deletion endpoint works end-to-end

---

## 10. Observability & Ops

- **Structured logging** (pino), correlation IDs across REST + socket events.
- **Metrics** (Prometheus): match latency, pool size, P2P-vs-TURN ratio (cost signal!),
  active connections, error rates → **Grafana** dashboards.
- **Health/readiness** endpoints for API, signaling, coturn.
- **Alerting** on TURN egress spikes (budget guard), error-rate, match starvation.
- CI: typecheck, lint, test, `npm audit`; Docker build; deploy.

---

## 11. Cost Plan

| Service | Tier | Cost |
|---------|------|------|
| Cloudflare | Free | $0 |
| PostgreSQL | Supabase free → RDS | $0 → preserve credits |
| Redis | Upstash free → ElastiCache | $0 → preserve credits |
| API + Signaling | 1–2× EC2 `t4g.small` (ARM) | ~$12–24/mo (credits) |
| coturn (TURN) | 1× EC2 `t4g.small` | ~$12/mo + **egress = variable** |
| **Egress** | The number to watch | Keep media P2P; cap TURN bitrate |

**Strategy:** DB + Redis on **free external tiers**; spend AWS credits only on **compute**
(signaling + coturn). Cap TURN relay bitrate, prefer P2P, monitor the **P2P:TURN ratio** as a
live cost metric. This stretches $100 into a real MVP launch + early users.

---

## 12. Phased Roadmap (through Phase 4)

### Phase 0 — Foundations (Week 1)
**Goal:** running, deployable skeleton.
- Monorepo + NestJS + TypeScript scaffold; ESLint/Prettier; CI pipeline.
- Docker Compose for local **Postgres + Redis**.
- Prisma schema + first migration ([§6](#6-data-model-postgresql-via-prisma)).
- Config/secrets management, health checks, structured logging.
- **Deliverable:** app boots locally + in CI; DB/Redis connected; `/health` green.
- **DoD:** CI passes, `npm audit` clean, secrets externalized.

### Phase 1 — Accounts & Profiles (Week 1–2)
**Goal:** users can sign in and set preferences securely.
- GitHub + Google OAuth + email signup (argon2id).
- JWT access + refresh (httpOnly cookies), NestJS auth guards.
- **Age gate (18+)**.
- Profile CRUD: tech stack, role, interested-in, region, languages — Zod validated.
- helmet, CORS allow-list, CSP, baseline rate limiting on auth.
- GDPR account/data **deletion endpoint**.
- **Deliverable:** secure login + persistent profiles.
- **DoD:** security checklist ([§9.6](#96-security-checklist-definition-of-done-per-phase)) green for auth/profile.

### Phase 2 — Matchmaking + Text Chat (Week 2–3)
**Goal:** a fully usable product (text-only) on the real matchmaking core.
- Redis waiting pool + matching worker ([§7](#7-matchmaking-engine)).
- Socket.IO gateway (JWT-authed), rooms, "Find" / "Next" / "Cancel".
- **Real-time text chat** end-to-end between matched users.
- Recent-match cooldown; rate limiting on match/socket events.
- Presence + heartbeat; clean room teardown.
- **Deliverable:** 🎉 **shippable text-chat product** — match by stack/role/interests/region.
- **DoD:** load test the match loop; no starvation in thin pools (relaxation works).

### Phase 3 — WebRTC Audio/Video (Week 3–4)
**Goal:** layer live audio/video onto the same matchmaking core.
- WebRTC signaling over Socket.IO (offer/answer/ICE).
- **Self-hosted coturn** (TURN/STUN) on EC2.
- **Ephemeral TURN credentials** (time-limited HMAC).
- Media negotiation, P2P-first with TURN fallback; "Next" tears down media cleanly.
- Track **P2P:TURN ratio** metric (cost guard).
- **Deliverable:** text + audio + video matching, end-to-end.
- **DoD:** verified P2P + relay paths; TURN creds expire; egress monitored.

### Phase 4 — Safety, Moderation & Scale (Week 4+)
**Goal:** production hardening, trust & safety, scale-out.
- **Report → review → ban** pipeline + admin tooling; auto-ban on thresholds.
- **Block** enforcement in matchmaking.
- **AI moderation:** NSFW frame sampling (Rekognition/open-source) + text toxicity.
- Full **audit logging**; abuse analytics.
- Horizontal scaling: multi-node signaling via Redis adapter; autoscaling; (→ ECS/Fargate).
- Load testing to target concurrency; Grafana dashboards + alerting.
- Egress optimization (bitrate caps, TURN region placement).
- **Deliverable:** safe, observable, horizontally scalable platform.
- **DoD:** moderation pipeline exercised end-to-end; load test at target; cost alerts live.

### Milestone summary
| Phase | Outcome | Usable product? |
|-------|---------|-----------------|
| 0 | Foundations | No |
| 1 | Accounts + profiles | No |
| 2 | Matchmaking + **text chat** | ✅ Yes |
| 3 | + **Audio/Video** | ✅ Yes (full vision) |
| 4 | Safety + scale | ✅ Production-ready |

---

## 13. Open Questions

1. **Age verification depth** — self-attestation checkbox vs. third-party ID verification
   (cost + friction vs. legal safety)? Recommend at least stronger-than-checkbox before public launch.
2. **Role matching semantics** — pair *similar* roles (frontend↔frontend) or *complementary*
   (frontend↔backend)? Make it a user toggle?
3. **Session time limits** — cap call length / daily usage to control abuse + egress?
4. **Region granularity** — continent buckets vs. country-level (matching quality vs. pool depth)?
5. **Data residency** — any region-specific hosting requirements (EU users)?

---

## 14. Immediate Next Step

Scaffold **Phase 0 + Phase 1 foundation**: NestJS + TypeScript, Prisma schema & migration,
Redis + Socket.IO wiring, Docker Compose (Postgres + Redis), auth module skeleton, matchmaking
module stub — a running foundation to build on.
