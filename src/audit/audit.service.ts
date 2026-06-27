import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Append-only audit trail for sensitive actions (DESIGN.md §9.5): bans, reports, blocks,
 * account deletion, age verification. Never throws into the caller — a failed audit write
 * must not break the action, but it is logged loudly.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(
    action: string,
    opts: {
      actorId?: string | null;
      target?: string | null;
      metadata?: Prisma.InputJsonValue;
    } = {},
  ): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action,
          actorId: opts.actorId ?? null,
          target: opts.target ?? null,
          metadata: opts.metadata,
        },
      });
    } catch (e) {
      this.logger.error(`Audit write failed for "${action}": ${(e as Error).message}`);
    }
  }
}
