import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { RedisService } from '../common/redis/redis.service';
import type { Env } from '../config/env.validation';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface IceConfig {
  iceServers: IceServer[];
  ttl: number;
}

/**
 * Mints short-lived TURN credentials using coturn's "REST API" / time-limited credential
 * scheme (DESIGN.md §8): the username embeds an expiry timestamp and the password is an
 * HMAC of that username keyed by a secret shared with coturn (static-auth-secret).
 *
 * Nothing long-lived is ever handed to the browser, so a leaked credential expires fast.
 */
@Injectable()
export class TurnService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly redis: RedisService,
  ) {}

  mintFor(userId: string): IceConfig {
    const secret = this.config.get('TURN_SECRET', { infer: true });
    const ttl = this.config.get('TURN_TTL', { infer: true });
    const turnUrls = this.config.get('TURN_URLS', { infer: true });
    const stunUrls = this.config.get('STUN_URLS', { infer: true });

    // coturn expects: username = "<unix-expiry>:<arbitrary>"; password = base64(HMAC-SHA1(secret, username))
    const expiry = Math.floor(Date.now() / 1000) + ttl;
    const username = `${expiry}:${userId}`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');

    const iceServers: IceServer[] = [{ urls: stunUrls }];
    if (turnUrls.length > 0) {
      iceServers.push({ urls: turnUrls, username, credential });
    }
    return { iceServers, ttl };
  }

  /** Track P2P vs relayed connections — the live cost signal (DESIGN.md §11). */
  async recordPath(relay: boolean): Promise<void> {
    await this.redis.client.incr(relay ? 'metric:webrtc:relay' : 'metric:webrtc:p2p');
  }

  async pathStats(): Promise<{ p2p: number; relay: number; relayRatio: number }> {
    const [p2p, relay] = await this.redis.client.mget('metric:webrtc:p2p', 'metric:webrtc:relay');
    const p = Number(p2p ?? 0);
    const r = Number(relay ?? 0);
    const total = p + r;
    return { p2p: p, relay: r, relayRatio: total === 0 ? 0 : r / total };
  }
}
