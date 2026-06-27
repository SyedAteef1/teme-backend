import { Injectable } from '@nestjs/common';
import { ReportStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { TurnService } from '../turn/turn.service';
import { mmKeys } from '../matchmaking/matchmaking.keys';

export interface OpsMetrics {
  matchmaking: { waitingByRegion: Record<string, number>; totalWaiting: number };
  sessions: { active: number };
  safety: { openReports: number; bannedUsers: number };
  webrtc: { p2p: number; relay: number; relayRatio: number };
}

/** Aggregates live operational metrics for dashboards/alerts (DESIGN.md §10). */
@Injectable()
export class MetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly turn: TurnService,
  ) {}

  async collect(): Promise<OpsMetrics> {
    const regions = await this.redis.client.smembers(mmKeys.regions);
    const waitingByRegion: Record<string, number> = {};
    let totalWaiting = 0;
    for (const region of regions) {
      const n = await this.redis.client.zcard(mmKeys.pool(region));
      waitingByRegion[region] = n;
      totalWaiting += n;
    }

    const [active, openReports, bannedUsers, webrtc] = await Promise.all([
      this.prisma.session.count({ where: { endedAt: null } }),
      this.prisma.report.count({ where: { status: ReportStatus.open } }),
      this.prisma.user.count({ where: { isBanned: true } }),
      this.turn.pathStats(),
    ]);

    return {
      matchmaking: { waitingByRegion, totalWaiting },
      sessions: { active },
      safety: { openReports, bannedUsers },
      webrtc,
    };
  }
}
