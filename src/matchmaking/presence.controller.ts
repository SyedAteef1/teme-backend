import { Controller, Get } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MatchmakingService } from './matchmaking.service';

/** Public live stats (no auth) for the landing page. */
@Controller('presence')
export class PresenceController {
  constructor(private readonly matchmaking: MatchmakingService) {}

  @Get('online')
  @Throttle({ default: { ttl: 10_000, limit: 60 } })
  async online() {
    const [online, connections] = await Promise.all([
      this.matchmaking.onlineCount(),
      this.matchmaking.totalConnections(),
    ]);
    return { online, connections };
  }
}
