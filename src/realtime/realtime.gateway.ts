import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { NotFoundException } from '@nestjs/common';
import { RateLimiterService } from '../common/redis/rate-limiter.service';
import { ProfilesService } from '../profiles/profiles.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';
import { MatchPrefs, Pairing, toPartnerView } from '../matchmaking/matchmaking.types';
import type { Env } from '../config/env.validation';
import { TurnService } from '../turn/turn.service';
import { ModerationService } from '../moderation/moderation.service';
import { SocketData, verifySocket } from './socket-auth';
import { chatMessageSchema } from './dto/chat.schema';
import {
  connectedSchema,
  iceCandidateSchema,
  sdpAnswerSchema,
  sdpOfferSchema,
} from './dto/webrtc.schema';
import type { ZodSchema } from 'zod';

/** Direct-message channel for a single user (their sockets, across all nodes). */
const userChannel = (userId: string) => `user:${userId}`;

@WebSocketGateway({ cors: { origin: true, credentials: true } })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private sweepTimer?: NodeJS.Timeout;

  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly profiles: ProfilesService,
    private readonly matchmaking: MatchmakingService,
    private readonly rateLimiter: RateLimiterService,
    private readonly turn: TurnService,
    private readonly moderation: ModerationService,
  ) {}

  afterInit(): void {
    // Fresh start → no one is connected yet; clear any stale online entries.
    this.matchmaking.resetOnline().catch(() => undefined);
    // Anti-starvation sweeper: pairs users who've waited too long (DESIGN.md §7.2).
    this.sweepTimer = setInterval(() => {
      this.matchmaking
        .sweepOnce()
        .then((pairings) => pairings.forEach((p) => this.notifyPairing(p)))
        .catch((e) => this.logger.error(`Sweep failed: ${e.message}`));
    }, 3000);
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  // ── Connection lifecycle ──────────────────────────────────

  async handleConnection(client: Socket): Promise<void> {
    const secret = this.config.get('JWT_ACCESS_SECRET', { infer: true });
    const payload = await verifySocket(client, this.jwt, secret);
    if (!payload) {
      client.emit('error', { message: 'Unauthorized' });
      client.disconnect(true);
      return;
    }

    const data: SocketData = {
      userId: payload.sub,
      email: payload.email,
      ageVerified: payload.ageVerified,
    };
    client.data = data;
    await client.join(userChannel(data.userId));
    await this.matchmaking.setPresence(data.userId);
    await this.matchmaking.addOnline(data.userId);
    await this.broadcastOnline();
    this.logger.debug(`Socket connected: ${data.userId}`);
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const data = client.data as SocketData;
    if (!data?.userId) return;
    await this.matchmaking.cancel(data.userId);
    const left = await this.matchmaking.leaveRoom(data.userId, 'disconnect');
    if (left) {
      this.server
        .to(userChannel(left.partnerId))
        .emit('match:partner_left', { roomId: left.roomId, reason: 'disconnect' });
    }
    await this.matchmaking.clearPresence(data.userId);
    await this.matchmaking.removeOnline(data.userId);
    await this.broadcastOnline();
  }

  /** Push the current online count to every connected client. */
  private async broadcastOnline(): Promise<void> {
    const count = await this.matchmaking.onlineCount();
    this.server.emit('presence:online', { count });
  }

  // ── Matchmaking ───────────────────────────────────────────

  @SubscribeMessage('match:find')
  async onFind(client: Socket): Promise<void> {
    const data = client.data as SocketData;
    if (!data.ageVerified) {
      client.emit('error', { message: 'Age verification (18+) required' });
      return;
    }
    if (!(await this.allow(`find:${data.userId}`, 20, 60))) {
      client.emit('error', { message: 'Slow down' });
      return;
    }
    await this.queue(client, data.userId);
  }

  @SubscribeMessage('match:cancel')
  async onCancel(client: Socket): Promise<void> {
    const data = client.data as SocketData;
    await this.matchmaking.cancel(data.userId);
    client.emit('match:cancelled');
  }

  @SubscribeMessage('match:next')
  async onNext(client: Socket): Promise<void> {
    const data = client.data as SocketData;
    if (!(await this.allow(`next:${data.userId}`, 30, 60))) {
      client.emit('error', { message: 'Slow down' });
      return;
    }
    const left = await this.matchmaking.leaveRoom(data.userId, 'next');
    if (left) {
      this.server
        .to(userChannel(left.partnerId))
        .emit('match:partner_left', { roomId: left.roomId, reason: 'next' });
    }
    await this.queue(client, data.userId);
  }

  // ── Text chat ─────────────────────────────────────────────

  @SubscribeMessage('chat:message')
  async onChat(client: Socket, payload: unknown): Promise<void> {
    const data = client.data as SocketData;
    if (!(await this.allow(`chat:${data.userId}`, 20, 10))) {
      client.emit('error', { message: 'Slow down' });
      return;
    }
    const parsed = chatMessageSchema.safeParse(payload);
    if (!parsed.success) {
      client.emit('error', { message: 'Invalid message' });
      return;
    }

    // Content moderation hook (DESIGN.md §9.5) — drop prohibited content before relay.
    const verdict = this.moderation.checkText(parsed.data.text);
    if (verdict.flagged) {
      client.emit('chat:blocked', { reason: verdict.reason });
      return;
    }

    const partnerId = await this.matchmaking.getPartnerId(data.userId);
    if (!partnerId) {
      client.emit('error', { message: 'Not in a chat' });
      return;
    }
    this.server.to(userChannel(partnerId)).emit('chat:message', {
      from: data.userId,
      text: parsed.data.text,
      at: Date.now(),
    });
  }

  // ── Contact swap (mutual opt-in) ──────────────────────────
  // Each peer taps "swap contacts" once. Handles are revealed to BOTH only when both have
  // offered — so nothing leaks to someone you skip past.

  @SubscribeMessage('contact:share')
  async onContactShare(client: Socket): Promise<void> {
    const data = client.data as SocketData;
    if (!(await this.allow(`contact:${data.userId}`, 10, 30))) {
      client.emit('error', { message: 'Slow down' });
      return;
    }
    const offer = await this.matchmaking.offerContact(data.userId);
    if (!offer) {
      client.emit('error', { message: 'Not in a chat' });
      return;
    }

    if (!offer.bothShared) {
      // Waiting on the partner — acknowledge to me, nudge them.
      client.emit('contact:pending');
      this.server.to(userChannel(offer.partnerId)).emit('contact:requested');
      return;
    }

    // Both opted in → reveal each peer's card to the other.
    const [mine, theirs] = await Promise.all([
      this.contactCard(data.userId),
      this.contactCard(offer.partnerId),
    ]);
    client.emit('contact:revealed', { partner: theirs });
    this.server.to(userChannel(offer.partnerId)).emit('contact:revealed', { partner: mine });
  }

  /** Build the public contact card a peer is allowed to see on a mutual swap. */
  private async contactCard(userId: string) {
    try {
      const p = await this.profiles.get(userId);
      return {
        userId,
        displayName: p.displayName,
        githubHandle: p.githubHandle ?? null,
        xHandle: p.xHandle ?? null,
      };
    } catch {
      return { userId, displayName: 'peer', githubHandle: null, xHandle: null };
    }
  }

  // ── WebRTC signaling (Phase 3) ────────────────────────────
  // The server only relays SDP/ICE between the two peers; media itself is P2P and
  // encrypted (DTLS-SRTP). It never touches our servers on the direct path.

  @SubscribeMessage('webrtc:offer')
  onOffer(client: Socket, payload: unknown): Promise<void> {
    return this.relaySignal(client, 'webrtc:offer', payload, sdpOfferSchema);
  }

  @SubscribeMessage('webrtc:answer')
  onAnswer(client: Socket, payload: unknown): Promise<void> {
    return this.relaySignal(client, 'webrtc:answer', payload, sdpAnswerSchema);
  }

  @SubscribeMessage('webrtc:ice-candidate')
  onIce(client: Socket, payload: unknown): Promise<void> {
    return this.relaySignal(client, 'webrtc:ice-candidate', payload, iceCandidateSchema);
  }

  /** Client reports how the peer connection resolved — feeds the P2P:TURN cost metric. */
  @SubscribeMessage('webrtc:connected')
  async onConnected(client: Socket, payload: unknown): Promise<void> {
    const parsed = connectedSchema.safeParse(payload);
    if (!parsed.success) return;
    await this.turn.recordPath(parsed.data.relay);
  }

  /** Validate a signaling payload and forward it to the current partner, tagged with sender. */
  private async relaySignal(
    client: Socket,
    event: string,
    payload: unknown,
    schema: ZodSchema,
  ): Promise<void> {
    const data = client.data as SocketData;
    if (!(await this.allow(`sig:${data.userId}`, 100, 10))) return; // generous: ICE is chatty
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      client.emit('error', { message: `Invalid ${event} payload` });
      return;
    }
    const partnerId = await this.matchmaking.getPartnerId(data.userId);
    if (!partnerId) {
      client.emit('error', { message: 'Not in a call' });
      return;
    }
    this.server.to(userChannel(partnerId)).emit(event, { from: data.userId, ...parsed.data });
  }

  // ── Helpers ───────────────────────────────────────────────

  /** Build the caller's match prefs from their saved profile, or signal it's missing. */
  private async queue(client: Socket, userId: string): Promise<void> {
    let prefs: MatchPrefs;
    try {
      const p = await this.profiles.get(userId);
      prefs = {
        userId,
        displayName: p.displayName,
        region: p.region,
        role: p.role,
        techStack: p.techStack,
        interestedIn: p.interestedIn,
        languages: p.languages,
      };
    } catch (e) {
      if (e instanceof NotFoundException) {
        client.emit('error', { message: 'Set up your profile before matching' });
        return;
      }
      throw e;
    }

    const pairing = await this.matchmaking.enqueue(prefs);
    if (pairing) this.notifyPairing(pairing);
    else client.emit('match:waiting');
  }

  /** Tell both users they've matched, each seeing the other's partner view. */
  private notifyPairing(pairing: Pairing): void {
    const { room, a, b } = pairing;
    this.server
      .to(userChannel(a.userId))
      .emit('match:found', { roomId: room.id, partner: toPartnerView(b) });
    this.server
      .to(userChannel(b.userId))
      .emit('match:found', { roomId: room.id, partner: toPartnerView(a) });
  }

  private async allow(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const { allowed } = await this.rateLimiter.hit(key, limit, windowSeconds);
    return allowed;
  }
}
