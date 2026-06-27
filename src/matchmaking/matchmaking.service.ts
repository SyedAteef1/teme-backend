import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../common/redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  MM_CONTACT_OFFER_TTL,
  MM_PREFS_TTL,
  MM_PRESENCE_TTL,
  MM_RECENT_COOLDOWN,
  MM_STALE_WAIT_MS,
  mmKeys,
} from './matchmaking.keys';
import { LeaveReason, MatchPrefs, Pairing, Room } from './matchmaking.types';
import { intentCompatible, score } from './scoring';

const SCAN_LIMIT = 50; // how many waiting candidates to score per attempt
const CLAIM_RETRIES = 5;

// Atomically remove a candidate from the pool; returns 1 if WE claimed them.
const CLAIM_SCRIPT = `
  if redis.call('ZREM', KEYS[1], ARGV[1]) == 1 then return 1 else return 0 end
`;

@Injectable()
export class MatchmakingService {
  private readonly logger = new Logger(MatchmakingService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  private get r() {
    return this.redis.client;
  }

  // ── Presence ──────────────────────────────────────────────

  async setPresence(userId: string): Promise<void> {
    await this.r.set(mmKeys.presence(userId), '1', 'EX', MM_PRESENCE_TTL);
  }

  async clearPresence(userId: string): Promise<void> {
    await this.r.del(mmKeys.presence(userId));
  }

  // ── Online count (live) ───────────────────────────────────

  async addOnline(userId: string): Promise<void> {
    await this.r.sadd(mmKeys.online, userId);
  }
  async removeOnline(userId: string): Promise<void> {
    await this.r.srem(mmKeys.online, userId);
  }
  async onlineCount(): Promise<number> {
    return this.r.scard(mmKeys.online);
  }
  /** Lifetime number of dev↔dev connections made. */
  async totalConnections(): Promise<number> {
    return Number((await this.r.get(mmKeys.totalConnections)) ?? 0);
  }
  /** Clear stale entries on server start (no one is connected yet). */
  async resetOnline(): Promise<void> {
    await this.r.del(mmKeys.online);
  }

  // ── Queue / match ─────────────────────────────────────────

  /**
   * Put a user into the pool and try to match them immediately. Returns a Pairing if a
   * partner was found (a = this user), otherwise null (they're now waiting).
   */
  async enqueue(prefs: MatchPrefs, relaxed = false): Promise<Pairing | null> {
    await this.savePrefs(prefs);
    const match = await this.tryMatch(prefs, relaxed);
    if (match) return match;

    // No partner yet — join the waiting pool.
    await this.r.zadd(mmKeys.pool(prefs.region), Date.now(), prefs.userId);
    await this.r.sadd(mmKeys.regions, prefs.region);
    return null;
  }

  /** Remove a user from the waiting pool (e.g. they cancelled or disconnected). */
  async cancel(userId: string): Promise<void> {
    const prefs = await this.loadPrefs(userId);
    if (prefs) await this.r.zrem(mmKeys.pool(prefs.region), userId);
    await this.r.del(mmKeys.prefs(userId));
  }

  private async tryMatch(prefs: MatchPrefs, relaxed: boolean): Promise<Pairing | null> {
    for (let attempt = 0; attempt < CLAIM_RETRIES; attempt++) {
      const best = await this.findBestCandidate(prefs, relaxed);
      if (!best) return null;

      const claimed = await this.r.eval(CLAIM_SCRIPT, 1, mmKeys.pool(prefs.region), best.userId);
      if (claimed !== 1) continue; // someone else grabbed them — rescan

      const room = await this.createRoom(prefs.userId, best.userId);
      await this.markRecent(prefs.userId, best.userId);
      await this.r.del(mmKeys.prefs(best.userId));
      this.logger.log(`Matched ${prefs.userId} ↔ ${best.userId} in room ${room.id}`);
      return { room, a: prefs, b: best };
    }
    return null;
  }

  private async findBestCandidate(prefs: MatchPrefs, relaxed: boolean): Promise<MatchPrefs | null> {
    const ids = await this.r.zrange(mmKeys.pool(prefs.region), 0, SCAN_LIMIT - 1);
    let best: MatchPrefs | null = null;
    let bestScore = -1;

    for (const id of ids) {
      if (id === prefs.userId) continue;
      const cand = await this.loadPrefs(id);
      if (!cand) {
        await this.r.zrem(mmKeys.pool(prefs.region), id); // prune stale entry
        continue;
      }
      if (await this.recentlyMatched(prefs.userId, id)) continue;
      if (await this.areBlocked(prefs.userId, id)) continue;
      if (!relaxed && !intentCompatible(prefs, cand)) continue;

      const candScore = score(prefs, cand);
      if (candScore > bestScore) {
        bestScore = candScore;
        best = cand;
      }
    }
    return best;
  }

  // ── Rooms ─────────────────────────────────────────────────

  private async createRoom(a: string, b: string): Promise<Room> {
    const id = randomUUID();
    const createdAt = Date.now();
    await this.r
      .multi()
      .hset(mmKeys.room(id), { a, b, createdAt: String(createdAt) })
      .set(mmKeys.userRoom(a), id)
      .set(mmKeys.userRoom(b), id)
      .incr(mmKeys.totalConnections) // lifetime dev↔dev meet counter
      .exec();

    // Persist match metadata for safety/audit (no chat content — DESIGN.md §6).
    await this.prisma.session
      .create({ data: { id, userAId: a, userBId: b } })
      .catch((e) => this.logger.error(`Session persist failed for ${id}: ${e.message}`));

    return { id, a, b, createdAt };
  }

  async getRoomIdOf(userId: string): Promise<string | null> {
    return this.r.get(mmKeys.userRoom(userId));
  }

  /** The id of the user currently matched with `userId`, or null if not in a room. */
  async getPartnerId(userId: string): Promise<string | null> {
    const roomId = await this.r.get(mmKeys.userRoom(userId));
    if (!roomId) return null;
    const room = await this.r.hgetall(mmKeys.room(roomId));
    if (!room.a) return null;
    return room.a === userId ? room.b : room.a;
  }

  /**
   * Record that `userId` wants to swap contacts in their current room (mutual opt-in).
   * Returns the room/partner and whether BOTH peers have now offered, or null if the user
   * isn't in a room.
   */
  async offerContact(
    userId: string,
  ): Promise<{ roomId: string; partnerId: string; bothShared: boolean } | null> {
    const roomId = await this.r.get(mmKeys.userRoom(userId));
    if (!roomId) return null;
    const room = await this.r.hgetall(mmKeys.room(roomId));
    if (!room.a) return null;
    const partnerId = room.a === userId ? room.b : room.a;

    await this.r.set(mmKeys.contactOffer(roomId, userId), '1', 'EX', MM_CONTACT_OFFER_TTL);
    const partnerOffered = await this.r.exists(mmKeys.contactOffer(roomId, partnerId));
    return { roomId, partnerId, bothShared: partnerOffered === 1 };
  }

  /**
   * Tear down the room a user is in. Returns the partner's id (to notify) and room id,
   * or null if the user wasn't in a room.
   */
  async leaveRoom(
    userId: string,
    reason: LeaveReason,
  ): Promise<{ roomId: string; partnerId: string } | null> {
    const roomId = await this.r.get(mmKeys.userRoom(userId));
    if (!roomId) return null;

    const room = await this.r.hgetall(mmKeys.room(roomId));
    if (!room.a) {
      await this.r.del(mmKeys.userRoom(userId));
      return null;
    }
    const partnerId = room.a === userId ? room.b : room.a;

    await this.r.del(
      mmKeys.room(roomId),
      mmKeys.userRoom(room.a),
      mmKeys.userRoom(room.b),
      mmKeys.contactOffer(roomId, room.a),
      mmKeys.contactOffer(roomId, room.b),
    );
    await this.prisma.session
      .update({ where: { id: roomId }, data: { endedAt: new Date(), endReason: reason } })
      .catch(() => undefined);

    return { roomId, partnerId };
  }

  // ── Sweeper (anti-starvation) ─────────────────────────────

  /**
   * Pair up users who've waited past the stale threshold, ignoring soft scores so thin
   * pools don't starve (DESIGN.md §7.2 progressive relaxation). Returns new pairings to notify.
   */
  async sweepOnce(): Promise<Pairing[]> {
    const regions = await this.r.smembers(mmKeys.regions);
    const pairings: Pairing[] = [];
    const now = Date.now();

    for (const region of regions) {
      // Pull oldest waiters with their enqueue timestamps.
      const entries = await this.r.zrange(mmKeys.pool(region), 0, 19, 'WITHSCORES');
      const waiters: { id: string; since: number }[] = [];
      for (let i = 0; i < entries.length; i += 2) {
        waiters.push({ id: entries[i], since: Number(entries[i + 1]) });
      }
      if (waiters.length < 2 || now - waiters[0].since < MM_STALE_WAIT_MS) continue;

      // Greedily pair the oldest waiter with the first acceptable later waiter.
      const head = waiters[0];
      const headPrefs = await this.loadPrefs(head.id);
      if (!headPrefs) {
        await this.r.zrem(mmKeys.pool(region), head.id);
        continue;
      }
      for (let j = 1; j < waiters.length; j++) {
        const cand = waiters[j];
        if (await this.recentlyMatched(head.id, cand.id)) continue;
        if (await this.areBlocked(head.id, cand.id)) continue;
        const candPrefs = await this.loadPrefs(cand.id);
        if (!candPrefs) {
          await this.r.zrem(mmKeys.pool(region), cand.id);
          continue;
        }
        // Claim both atomically-ish (claim partner, then head).
        const claimedCand = await this.r.eval(CLAIM_SCRIPT, 1, mmKeys.pool(region), cand.id);
        if (claimedCand !== 1) continue;
        const claimedHead = await this.r.eval(CLAIM_SCRIPT, 1, mmKeys.pool(region), head.id);
        if (claimedHead !== 1) {
          // head taken by an immediate match; put candidate back.
          await this.r.zadd(mmKeys.pool(region), cand.since, cand.id);
          break;
        }
        const room = await this.createRoom(head.id, cand.id);
        await this.markRecent(head.id, cand.id);
        await this.r.del(mmKeys.prefs(head.id), mmKeys.prefs(cand.id));
        pairings.push({ room, a: headPrefs, b: candPrefs });
        break;
      }
    }
    return pairings;
  }

  // ── Helpers ───────────────────────────────────────────────

  private async savePrefs(prefs: MatchPrefs): Promise<void> {
    await this.r.set(mmKeys.prefs(prefs.userId), JSON.stringify(prefs), 'EX', MM_PREFS_TTL);
  }

  private async loadPrefs(userId: string): Promise<MatchPrefs | null> {
    const raw = await this.r.get(mmKeys.prefs(userId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as MatchPrefs;
    } catch {
      return null;
    }
  }

  private async markRecent(a: string, b: string): Promise<void> {
    await this.r
      .multi()
      .set(mmKeys.recent(a, b), '1', 'EX', MM_RECENT_COOLDOWN)
      .set(mmKeys.recent(b, a), '1', 'EX', MM_RECENT_COOLDOWN)
      .exec();
  }

  private async recentlyMatched(a: string, b: string): Promise<boolean> {
    return (await this.r.exists(mmKeys.recent(a, b))) === 1;
  }

  private async areBlocked(a: string, b: string): Promise<boolean> {
    const block = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: a, blockedId: b },
          { blockerId: b, blockedId: a },
        ],
      },
      select: { blockerId: true },
    });
    return block !== null;
  }
}
