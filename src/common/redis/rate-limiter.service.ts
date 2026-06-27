import { Injectable } from '@nestjs/common';
import { RedisService } from './redis.service';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
}

/**
 * Fixed-window rate limiter backed by Redis (DESIGN.md §9.3). Used for WebSocket events
 * (chat spam, "Next" spam) where the HTTP ThrottlerGuard doesn't apply.
 *
 * Atomic via a tiny Lua script: INCR then set TTL on first hit.
 */
@Injectable()
export class RateLimiterService {
  // KEYS[1]=bucket  ARGV[1]=limit  ARGV[2]=windowSeconds
  private static readonly SCRIPT = `
    local current = redis.call('INCR', KEYS[1])
    if current == 1 then
      redis.call('EXPIRE', KEYS[1], ARGV[2])
    end
    local limit = tonumber(ARGV[1])
    if current > limit then
      return {0, 0}
    end
    return {1, limit - current}
  `;

  constructor(private readonly redis: RedisService) {}

  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const bucket = `rl:${key}`;
    const [allowed, remaining] = (await this.redis.client.eval(
      RateLimiterService.SCRIPT,
      1,
      bucket,
      limit,
      windowSeconds,
    )) as [number, number];
    return { allowed: allowed === 1, remaining };
  }
}
