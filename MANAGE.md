# DevMatch — Managing the Live Deployment

Everything you need to run, inspect, and update the deployed backend.

## At a glance

| | |
|---|---|
| **Live URL** | https://13.206.6.189.nip.io/api/v1 |
| **Health** | https://13.206.6.189.nip.io/api/v1/health/ready |
| **Server** | AWS EC2 `t4g.small`, Ubuntu 24.04, ap-south-1 (Mumbai) |
| **Public IP** | 13.206.6.189 |
| **SSH key** | `~/Downloads/devmatch-sg.pem` |
| **App folder (on server)** | `~/devmatch-backend` |
| **Runs** | api · postgres · redis · coturn · caddy (all in Docker) |

---

## 1. Connect to the server

```bash
ssh -i ~/Downloads/devmatch-sg.pem ubuntu@13.206.6.189
cd ~/devmatch-backend
```

### Make the commands short (one-time setup)
The full compose command is long. Add an alias so you can just type `dc`:

```bash
echo "alias dc='sudo docker compose --env-file ~/devmatch-backend/.env.production -f ~/devmatch-backend/docker-compose.prod.yml'" >> ~/.bashrc
source ~/.bashrc
```

Now `dc ps`, `dc logs -f api`, etc. **Every `dc` below = that full command.** If you skip the
alias, replace `dc` with:
```
sudo docker compose --env-file .env.production -f docker-compose.prod.yml
```

---

## 2. Everyday operations

```bash
dc ps                      # what's running + health
dc restart api             # restart just the API
dc restart                 # restart everything
dc down                    # stop everything (data is kept in volumes)
dc up -d                   # start everything
dc up -d --build           # rebuild + start (use after code changes)
```

---

## 3. Checking logs  ← (these are "this logs")

The application logs are the **Docker container logs** (JSON, one line per request/event),
stored on the EC2 box. View them with:

```bash
dc logs api                 # all API logs so far
dc logs -f api              # live tail (Ctrl-C to stop)
dc logs --tail 100 api      # last 100 lines
dc logs --since 15m api     # last 15 minutes
dc logs api coturn          # multiple services at once
dc logs                     # everything (api, db, redis, coturn, caddy)
```

Useful filters:
```bash
dc logs api | grep -i error          # only errors
dc logs api | grep '"statusCode":5'  # 5xx responses
dc logs coturn                       # TURN relay activity
dc logs caddy                        # TLS / cert / proxy logs
```

Save a snapshot to a file (e.g. to share):
```bash
dc logs --since 1h api > /tmp/api.log
```

> The API logs are **structured JSON** (pino). Each line is an event with `level`, `time`,
> `msg`, and request details. `level:30`=info, `40`=warn, `50`=error.

### "Cloud logs" (AWS CloudWatch) — optional
Right now logs live **only on the server** (in Docker), not in AWS CloudWatch. In the AWS
Console, CloudWatch shows **infrastructure** metrics (EC2 → your instance → **Monitoring** tab:
CPU, network, disk) — but **not** the app logs unless you ship them there.

To send container logs to CloudWatch (optional, costs a little), add this to each service in
`docker-compose.prod.yml` and give the instance an IAM role with `CloudWatchAgentServerPolicy`:
```yaml
    logging:
      driver: awslogs
      options:
        awslogs-region: ap-south-1
        awslogs-group: devmatch
        awslogs-create-group: "true"
```
Then logs appear in **CloudWatch → Log groups → devmatch**. For now, `dc logs` is all you need.

---

## 4. Deploy code changes

The code was uploaded as a tarball (not git yet). Two ways to update:

**A. Re-upload from your Mac** (current setup), from the project folder:
```bash
tar czf /tmp/devmatch-src.tgz --exclude=node_modules --exclude=dist --exclude=.git \
  --exclude=coverage --exclude='.env' --exclude='.env.production' --exclude='*.pem' \
  --exclude='*.ppk' -C . .
scp -i ~/Downloads/devmatch-sg.pem /tmp/devmatch-src.tgz ubuntu@13.206.6.189:/tmp/
ssh -i ~/Downloads/devmatch-sg.pem ubuntu@13.206.6.189 \
  'tar xzf /tmp/devmatch-src.tgz -C ~/devmatch-backend && cd ~/devmatch-backend && \
   sudo docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build'
```

**B. With Git (recommended)** — once the repo is on GitHub, on the server it becomes:
```bash
cd ~/devmatch-backend && git pull && dc up -d --build
```

DB migrations run automatically on every API start (`prisma migrate deploy`).

---

## 5. Change configuration / secrets

All config lives in `~/devmatch-backend/.env.production` on the server.

```bash
nano ~/devmatch-backend/.env.production   # edit
dc up -d api                              # restart API to apply
```

### Make yourself an admin (for /reports, /bans, /admin/metrics)
```bash
# set ADMIN_EMAILS to YOUR personal email (the one you register/login with)
sed -i 's/^ADMIN_EMAILS=.*/ADMIN_EMAILS=you@personal-email.com/' ~/devmatch-backend/.env.production
dc up -d api
```

### Enable GitHub / Google login
1. Register an OAuth app with callback `https://13.206.6.189.nip.io/api/v1/auth/github/callback`
   (and the Google equivalent).
2. Put the client id/secret into `.env.production` (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, …).
3. `dc up -d api`.

---

## 6. Database backup & restore

```bash
# Backup
dc exec -T postgres pg_dump -U devmatch devmatch > ~/backup_$(date +%F).sql

# Restore (DANGER: overwrites)
cat backup.sql | dc exec -T postgres psql -U devmatch devmatch
```

---

## 7. Health, metrics & TLS

```bash
curl https://13.206.6.189.nip.io/api/v1/health/ready      # liveness + DB/Redis
curl https://13.206.6.189.nip.io/api/v1/turn/stats        # (admin) P2P:TURN ratio
# Ops metrics (needs an admin JWT):
curl https://13.206.6.189.nip.io/api/v1/admin/metrics -H "Authorization: Bearer <admin-jwt>"
```

- **TLS** is automatic via Caddy (Let's Encrypt), auto-renews. Cert logs: `dc logs caddy`.
- **Watch `webrtc.relayRatio`** in metrics — it's your video egress (cost) signal.

---

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| Site down | `dc ps` (are containers up + healthy?), `dc logs api` |
| API won't start | `dc logs api` — usually a bad value in `.env.production` |
| TLS error | `dc logs caddy` — DNS must resolve to 13.206.6.189, ports 80/443 open |
| Video won't connect | `dc logs coturn`; confirm SG allows UDP 3478 + 49160-49200 |
| Out of memory on build | swap is enabled; if still failing, build the image elsewhere |
| Reset everything (keep data) | `dc down && dc up -d` |
| Reset INCLUDING data | `dc down -v` ⚠️ deletes the database |

---

## 9. Quick reference card

```bash
dc ps                       # status
dc logs -f api              # live app logs
dc restart api              # restart API
dc up -d --build            # deploy changes
nano .env.production         # edit config (then: dc up -d api)
dc exec -T postgres pg_dump -U devmatch devmatch > backup.sql   # backup
```
