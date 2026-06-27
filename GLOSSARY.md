# DevMatch — Plain-English Glossary & Concepts

A beginner-friendly reference for the AWS setup and the technologies in this project.
No assumed knowledge — every term explained with an analogy.

---

# Part 1: The Security Group — what it is and what we set

## What a security group *is*
Think of your EC2 server as a **building**. A **security group is the building's security guard
at the doors.** It decides **who is allowed to come in, and through which door.**

- Every "door" is a **port** (just a numbered entry point — port 443, port 22, etc.).
- Each **inbound rule** says: *"Allow traffic on this port, coming from this source."*
- If there's **no rule** for a door, the guard **blocks it** — that's the default. Nothing gets
  in unless you explicitly allow it.

So a security group is really a **firewall** — a list of "who's allowed in where."

## The rules we created, one by one

| Door (Port) | What it's for | Who we let in | Why |
|---|---|---|---|
| **22 (SSH)** | Logging into the server to run commands | **Only your IP** | This is the master key to the whole box — so we lock it to *just you*, nobody else on the internet. |
| **80 (HTTP)** | Plain web traffic | Everyone | Needed so Caddy can get its security certificate, and to redirect people to the secure version. |
| **443 (HTTPS)** | **Secure** web traffic (the real app) | Everyone | This is the main door your users come through — all the secure API + chat traffic. |
| **3478 TCP** | Video connection setup (TURN/STUN) | Everyone | Lets browsers find a path to each other for video. |
| **3478 UDP** | Same, but the UDP version | Everyone | Video uses UDP (a faster, real-time network protocol) — needs both. |
| **49160–49200 UDP** | Actual relayed video stream | Everyone | When two browsers can't connect directly, the video flows back through these doors. A *range* of 41 doors because many calls can happen at once. |

## The two big ideas behind those choices
1. **Only open what you must.** We opened 6 doors and **deliberately left the database doors
   (5432, 6379) shut.** Your Postgres and Redis have **no door to the internet at all** — only
   the app inside the building can reach them. That's a huge security win.
2. **Lock the dangerous door to yourself.** Port 22 (SSH = full control of the server) is
   restricted to **your IP only**. Everything else is public because a public app *has* to be
   reachable, but the "admin key" never is.

> The orange warning AWS showed you ("0.0.0.0/0 allows all IPs") is **expected** — a public
> website has to accept visitors from anywhere. It's only a problem for sensitive doors like
> SSH, which we correctly locked down.

---

# Part 2: What each technology actually is (plain English)

Your app is made of several pieces. Here's what each one is, with an analogy.

### 🌐 Caddy
**What:** A **web server / reverse proxy** that sits at the front door.
**Its two jobs:**
1. **HTTPS (the padlock 🔒)** — it automatically gets and renews the security certificate that
   makes your site `https://` instead of `http://`. Normally this is a painful manual chore;
   Caddy does it for free, automatically.
2. **Reverse proxy** — it's the **receptionist**. Visitors arrive at Caddy (the front desk), and
   Caddy passes them to the actual application running behind it. Users never talk to your app
   directly — always through Caddy.

*Analogy: Caddy is the secure, locked front entrance with a receptionist. Your app sits in a
back office and never deals with the public directly.*

### 🔒 TLS / SSL / HTTPS / "certificate"
These all relate to the **padlock** in your browser.
- **HTTP** = unencrypted (anyone in between can read it).
- **HTTPS** = encrypted (the "S" = Secure).
- **TLS/SSL** = the technology that does the encryption.
- **Certificate** = a digital ID proving your site is really your site. Caddy gets this for you
  from a free provider called **Let's Encrypt**.

*Why it matters: browsers refuse to let websites use a camera/microphone unless the site is
HTTPS. So video literally won't work without it.*

### 🧠 The API (NestJS)
**What:** The **brain** of your app — the program that contains all the logic. "Someone wants to
register" → it checks the data, hashes the password, saves it. "Someone wants to match" → it runs
the matching logic. It's the worker that *does* everything.
*(NestJS is just the toolkit/framework it's built with, and TypeScript is the programming language.)*

### 🗄️ PostgreSQL ("Postgres")
**What:** The **database** — the permanent filing cabinet. Anything that must be remembered
forever lives here: user accounts, profiles, reports, bans. Structured into **tables** (like
spreadsheets: a `users` table, a `profiles` table…).

### ⚡ Redis
**What:** A **super-fast, temporary memory store.** Think **whiteboard** vs Postgres's filing
cabinet. It holds things that change constantly and don't need to be kept forever — like "who is
currently waiting to be matched" and "who's online right now." It's fast because it keeps
everything in memory. That's why it looked "empty" — it only fills up while people are actively
using the app.

### 🔌 WebSocket
**What:** A **live, always-open phone line** between the user's browser and your server.
- Normal web requests are like **sending a letter** — you ask, you get one reply, done.
- A WebSocket is like **keeping a phone call open** — the server can say "you got matched!" or
  "new message!" the instant it happens, without the user asking.
*Used for: matchmaking and chat, where the server needs to push updates instantly.*

### 📹 WebRTC, STUN, TURN, coturn
This is the **video/audio** system.
- **WebRTC** = the browser technology that lets two browsers **stream video directly to each
  other** (not through your server — which keeps it cheap and private).
- **STUN** = a helper that tells each browser "here's your public address" so they can find each
  other.
- **TURN** = a **relay/middleman** used *only* when two browsers can't connect directly (because
  of strict firewalls). The video bounces through it.
- **coturn** = the actual TURN/STUN software you're running on the server.

*Analogy: two people want to talk directly (WebRTC). STUN helps them exchange phone numbers. If a
firewall blocks the direct call, TURN/coturn acts as an operator who relays the call.*

### 📦 Docker / "container"
**What:** A way to package a program **with everything it needs to run**, in a sealed box (a
"container"). Your server runs **5 containers**: api, postgres, redis, coturn, caddy. Each is
isolated but they can talk to each other on a private internal network.
*Analogy: instead of installing 5 programs and hoping they don't conflict, each one lives in its
own self-contained shipping container. "Docker Compose" is the manifest that says "run these 5
containers together."*

### ☁️ EC2 / Elastic IP / nip.io
- **EC2** = the actual **rented computer (server)** in Amazon's data center in Mumbai.
- **Elastic IP** (`13.206.6.189`) = a **permanent public address** for that server, so it doesn't
  change.
- **nip.io** = a free trick that turns your IP address into a proper web *name*
  (`13.206.6.189.nip.io`), which Caddy needs to issue the security certificate (you can't get a
  padlock for a bare IP).

---

## Putting it all together in one picture
```
You (browser)
   │   types https://13.206.6.189.nip.io
   ▼
🔒 Caddy        ← front door: handles HTTPS, then forwards inside
   ▼
🧠 API (NestJS) ← the brain: runs all the logic
   ├──► 🗄️ Postgres   ← permanent storage (accounts, profiles)
   └──► ⚡ Redis       ← live state (who's online, who's matching)

📹 Video: browser ↔ browser directly (coturn helps only if needed)

🛡️ Security Group = the guard controlling which doors (ports) are open
```

---

## A few more terms you'll bump into

| Term | Plain meaning |
|---|---|
| **Port** | A numbered "door" on a server for a specific kind of traffic (80=web, 443=secure web, 22=admin login). |
| **IP address** | A computer's address on the internet (yours: `13.206.6.189`). |
| **SSH** | The secure way to log into a server's command line remotely. |
| **Firewall** | A filter that allows/blocks network traffic (your security group is one). |
| **TCP / UDP** | Two ways data travels. TCP = reliable (web pages). UDP = fast, real-time (video/voice). |
| **JWT (token)** | A signed digital "wristband" proving you're logged in, sent with each request. |
| **API** | The set of commands your app exposes (e.g. `POST /auth/login`) for a frontend to call. |
| **Frontend** | The website/app users actually see and click (not built yet — this repo is the *backend*). |
| **Backend** | The behind-the-scenes server, logic, and database (this project). |
| **Environment variables (`.env`)** | The settings + secrets the app reads at startup (passwords, keys). Never shared. |
| **Migration** | A versioned change to the database structure (e.g. "create the users table"). |
| **Container / Docker** | A sealed box holding a program + everything it needs to run. |
| **Let's Encrypt** | The free service that issues your HTTPS security certificate. |
