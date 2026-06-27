# DevMatch — EC2 Deployment Guide

Deploy the entire backend to **one AWS EC2 instance** with Docker Compose. Every step below
is copy-pasteable. Budgeted for your $100 AWS credits.

---

## 1. What runs where

Everything runs on a single EC2 box via `docker-compose.prod.yml`:

| Container | Role | Exposed to internet? |
|---|---|---|
| **api** | NestJS API + Socket.IO signaling | No — behind Caddy |
| **caddy** | Reverse proxy + automatic HTTPS (Let's Encrypt) | Yes — ports 80/443 |
| **postgres** | Database | No — internal only |
| **redis** | Matchmaking / presence / rate limits | No — internal only |
| **coturn** | WebRTC TURN/STUN (relays video when P2P fails) | Yes — 3478 + relay UDP |

**Why EC2 (not serverless):** the signaling layer holds long-lived WebSocket connections and
**coturn needs a real public IP with open UDP ports** — neither fits Lambda. This is the part
that "must run on a real host" referenced earlier.

> 💡 **To stretch credits further:** delete the `postgres` and `redis` services from
> `docker-compose.prod.yml` and point `DATABASE_URL` at **Supabase (free)** and `REDIS_URL` at
> **Upstash (free)**. Then EC2 only runs api + caddy + coturn.

---

## 2. Cost (rough, single box)

| Item | Type | ~Monthly |
|---|---|---|
| EC2 | `t4g.small` (2 vCPU, 2 GB, ARM) | ~$12 |
| EBS storage | 20 GB gp3 | ~$2 |
| Data egress | **the variable** — TURN relay burns this | watch it |
| Elastic IP | free while attached | $0 |

A `t4g.small` comfortably runs the whole MVP stack. The wildcard is **video relay egress** —
keep media P2P and watch `GET /api/v1/admin/metrics` (`webrtc.relayRatio`).

---

## 3. Prerequisites

- An AWS account with your $100 credits applied.
- A **domain name** you control (e.g. `yourdomain.com`). You'll use:
  - `api.yourdomain.com` → the API
  - `turn.yourdomain.com` → coturn
  - `app.yourdomain.com` → your (future) frontend
- The code pushed to a Git repo (GitHub) — or you'll `scp` it up.

---

## 4. Launch the EC2 instance

1. AWS Console → **EC2** → **Launch instance**.
2. **Name:** `devmatch-prod`.
3. **AMI:** Ubuntu Server 24.04 LTS (**Arm64** — matches `t4g`).
4. **Instance type:** `t4g.small`.
5. **Key pair:** create/download one (e.g. `devmatch.pem`) — for SSH.
6. **Network → Security group:** create new, rules in the next step.
7. **Storage:** 20 GB gp3.
8. Launch. Then **Network & Security → Elastic IPs → Allocate** and **Associate** it to this
   instance (gives you a stable public IP — note it down, call it `PUBLIC_IP`).

---

## 5. Security group (open ports)

Inbound rules on the instance's security group:

| Type | Protocol | Port range | Source | Why |
|---|---|---|---|---|
| SSH | TCP | 22 | **your IP only** | admin |
| HTTP | TCP | 80 | 0.0.0.0/0, ::/0 | Caddy (Let's Encrypt + redirect) |
| HTTPS | TCP | 443 | 0.0.0.0/0, ::/0 | API over TLS/WSS |
| Custom | TCP | 3478 | 0.0.0.0/0, ::/0 | TURN/STUN control |
| Custom | UDP | 3478 | 0.0.0.0/0, ::/0 | TURN/STUN control |
| Custom | UDP | 49160–49200 | 0.0.0.0/0, ::/0 | TURN media relay range |

> Do **not** open 5432 (Postgres) or 6379 (Redis) — they stay internal to Docker.

---

## 6. DNS records

At your DNS provider (or Cloudflare — see §11):

| Record | Type | Value | Notes |
|---|---|---|---|
| `api.yourdomain.com` | A | `PUBLIC_IP` | the API |
| `turn.yourdomain.com` | A | `PUBLIC_IP` | coturn — **must be a direct A record** (no proxy) |
| `app.yourdomain.com` | A/CNAME | your frontend host | later |

Wait for DNS to propagate before §9 (Caddy needs `api.yourdomain.com` resolving to the box to
issue a certificate).

---

## 7. SSH in and install Docker

```bash
ssh -i devmatch.pem ubuntu@PUBLIC_IP

# Install Docker Engine + Compose plugin
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Run docker without sudo
sudo usermod -aG docker $USER && newgrp docker
docker --version && docker compose version
```

---

## 8. Get the code and configure

```bash
git clone https://github.com/<you>/devmatch-backend.git
cd devmatch-backend

# Production env file
cp .env.production.example .env.production

# Generate strong secrets
echo "JWT_ACCESS_SECRET=$(openssl rand -hex 32)"
echo "JWT_REFRESH_SECRET=$(openssl rand -hex 32)"
echo "TURN_SECRET=$(openssl rand -hex 32)"
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"

nano .env.production   # paste the secrets above, set domains, PUBLIC_IP, ADMIN_EMAILS
```

In `.env.production` make sure to set:
- `PUBLIC_IP` = your Elastic IP
- `COOKIE_DOMAIN=yourdomain.com`, `CORS_ORIGINS=https://app.yourdomain.com`
- `DATABASE_URL` password must match `POSTGRES_PASSWORD`
- `TURN_URLS=turn:turn.yourdomain.com:3478`
- OAuth callback URLs → `https://api.yourdomain.com/...`
- `ADMIN_EMAILS=you@yourdomain.com`

Then edit **`Caddyfile`** — replace `api.yourdomain.com` with your real API hostname.

---

## 9. Build and launch

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

This builds the API image, starts Postgres + Redis, **runs DB migrations automatically**
(`prisma migrate deploy` on the api container), brings up Caddy (which fetches a TLS cert for
`api.yourdomain.com`), and starts coturn.

Check it:

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f api      # watch boot
curl https://api.yourdomain.com/api/v1/health/ready        # expect postgres+redis "up"
```

---

## 10. OAuth provider setup

For each provider, register an app and set the callback URL to your API:

- **GitHub** → Settings → Developer settings → OAuth Apps → callback
  `https://api.yourdomain.com/api/v1/auth/github/callback`
- **Google** → Cloud Console → Credentials → OAuth client → redirect URI
  `https://api.yourdomain.com/api/v1/auth/google/callback`

Put the client IDs/secrets in `.env.production`, then:

```bash
docker compose -f docker-compose.prod.yml up -d   # picks up new env
```

---

## 11. (Recommended) Put Cloudflare in front

Free DDoS + WAF + TLS (DESIGN.md §3):

1. Add your domain to Cloudflare, update your registrar's nameservers.
2. `api.yourdomain.com` → **Proxied (orange)**. Cloudflare supports WebSockets by default.
   Set SSL/TLS mode to **Full (strict)** — Caddy already serves a valid origin cert.
3. `turn.yourdomain.com` → **DNS only (grey)**. Cloudflare's free tier can't proxy TURN's UDP,
   so this must hit the EC2 IP directly.

---

## 12. Verify end-to-end

From your laptop, against the live domain:

```bash
# Health
curl https://api.yourdomain.com/api/v1/health/ready

# Register + get TURN credentials (smoke)
curl -i -X POST https://api.yourdomain.com/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@test.com","password":"supersecret123"}'
```

To exercise real audio/video you need the frontend driving `RTCPeerConnection` with the ICE
servers from `GET /api/v1/turn/credentials`. coturn relay is now real (public IP + open UDP),
so the path that couldn't be tested locally works here.

---

## 13. Operations

```bash
# Update to latest code
git pull && docker compose -f docker-compose.prod.yml up -d --build

# Logs
docker compose -f docker-compose.prod.yml logs -f api
docker compose -f docker-compose.prod.yml logs -f coturn

# Restart one service
docker compose -f docker-compose.prod.yml restart api

# DB backup
docker compose -f docker-compose.prod.yml exec postgres \
  pg_dump -U devmatch devmatch > backup_$(date +%F).sql

# Live ops metrics (admin token required)
curl https://api.yourdomain.com/api/v1/admin/metrics -H "Authorization: Bearer <admin-jwt>"
```

**Watch `webrtc.relayRatio`** in metrics — if it climbs, more video is being relayed through
your box (egress cost). Mitigate by adding TURN regions or capping bitrate client-side.

---

## 14. When you outgrow one box (scaling path)

The app is already built for this (DESIGN.md §3):

1. Move **Postgres → RDS** and **Redis → ElastiCache** (managed, durable).
2. Run **2+ api instances** behind an **Application Load Balancer** with sticky sessions; the
   Socket.IO **Redis adapter** already fans events across them — no code change.
3. Run **coturn on its own instance(s)**, sized for bandwidth, separate from the API.
4. Add autoscaling + CloudWatch alarms on the egress / error-rate / match-latency metrics.

---

## Quick reference

| Action | Command |
|---|---|
| Deploy / update | `docker compose -f docker-compose.prod.yml up -d --build` |
| Status | `docker compose -f docker-compose.prod.yml ps` |
| Logs | `docker compose -f docker-compose.prod.yml logs -f api` |
| Stop all | `docker compose -f docker-compose.prod.yml down` |
| Health | `curl https://api.yourdomain.com/api/v1/health/ready` |
