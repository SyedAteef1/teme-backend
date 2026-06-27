import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BanIssuer, Report, ReportStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';
import { TokensService } from '../auth/tokens.service';
import type { CreateBanDto, CreateReportDto } from './dto/safety.schema';

/** Distinct reporters with open reports needed to trigger an automatic ban. */
const AUTO_BAN_THRESHOLD = 3;

@Injectable()
export class SafetyService {
  private readonly logger = new Logger(SafetyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly matchmaking: MatchmakingService,
    private readonly tokens: TokensService,
  ) {}

  // ── Reports ───────────────────────────────────────────────

  async createReport(reporterId: string, dto: CreateReportDto): Promise<Report> {
    if (dto.reportedId === reporterId) {
      throw new BadRequestException('You cannot report yourself');
    }
    const report = await this.prisma.report.create({
      data: {
        reporterId,
        reportedId: dto.reportedId,
        sessionId: dto.sessionId,
        reason: dto.reason,
        details: dto.details,
      },
    });
    await this.audit.log('report.created', {
      actorId: reporterId,
      target: dto.reportedId,
      metadata: { reason: dto.reason },
    });

    await this.maybeAutoBan(dto.reportedId);
    return report;
  }

  /** Auto-ban a user once enough distinct people have open reports against them. */
  private async maybeAutoBan(reportedId: string): Promise<void> {
    const distinct = await this.prisma.report.findMany({
      where: { reportedId, status: ReportStatus.open },
      distinct: ['reporterId'],
      select: { reporterId: true },
    });
    if (distinct.length < AUTO_BAN_THRESHOLD) return;

    const user = await this.prisma.user.findUnique({ where: { id: reportedId } });
    if (!user || user.isBanned) return;

    await this.applyBan(reportedId, `Auto-ban: ${distinct.length} reports`, BanIssuer.auto, null);
    this.logger.warn(`Auto-banned ${reportedId} after ${distinct.length} reports`);
  }

  listReports(status?: ReportStatus): Promise<Report[]> {
    return this.prisma.report.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async reviewReport(adminId: string, reportId: string, status: ReportStatus): Promise<Report> {
    const existing = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (!existing) throw new NotFoundException('Report not found');

    const report = await this.prisma.report.update({ where: { id: reportId }, data: { status } });
    await this.audit.log('report.reviewed', {
      actorId: adminId,
      target: reportId,
      metadata: { status },
    });
    return report;
  }

  // ── Blocks ────────────────────────────────────────────────

  async createBlock(blockerId: string, blockedId: string): Promise<void> {
    if (blockerId === blockedId) throw new BadRequestException('You cannot block yourself');

    await this.prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      create: { blockerId, blockedId },
      update: {},
    });
    await this.audit.log('block.created', { actorId: blockerId, target: blockedId });

    // If they're currently matched together, tear the room down immediately.
    const partnerId = await this.matchmaking.getPartnerId(blockerId);
    if (partnerId === blockedId) {
      await this.matchmaking.leaveRoom(blockerId, 'reported');
    }
  }

  listBlocks(blockerId: string) {
    return this.prisma.block.findMany({
      where: { blockerId },
      select: { blockedId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async removeBlock(blockerId: string, blockedId: string): Promise<void> {
    await this.prisma.block
      .delete({ where: { blockerId_blockedId: { blockerId, blockedId } } })
      .catch(() => undefined); // idempotent
    await this.audit.log('block.removed', { actorId: blockerId, target: blockedId });
  }

  // ── Bans ──────────────────────────────────────────────────

  async banUser(adminId: string, dto: CreateBanDto): Promise<void> {
    const target = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!target) throw new NotFoundException('User not found');

    await this.applyBan(
      dto.userId,
      dto.reason,
      BanIssuer.admin,
      dto.expiresAt ? new Date(dto.expiresAt) : null,
      adminId,
    );
  }

  /** Core ban routine: flag user, record ban, kill sessions, pull from matchmaking. */
  private async applyBan(
    userId: string,
    reason: string,
    issuedBy: BanIssuer,
    expiresAt: Date | null,
    adminId?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isBanned: true } });
      await tx.ban.create({ data: { userId, reason, issuedBy, expiresAt } });
      // Resolve their open reports as actioned.
      await tx.report.updateMany({
        where: { reportedId: userId, status: ReportStatus.open },
        data: { status: ReportStatus.actioned },
      });
    });

    // Invalidate refresh tokens and remove them from live matchmaking state.
    await this.tokens.revokeAllForUser(userId);
    await this.matchmaking.cancel(userId);
    await this.matchmaking.leaveRoom(userId, 'banned');

    await this.audit.log('user.banned', {
      actorId: adminId ?? null,
      target: userId,
      metadata: { reason, issuedBy, expiresAt: expiresAt?.toISOString() ?? null },
    });
  }

  async unbanUser(adminId: string, userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!user.isBanned) throw new ForbiddenException('User is not banned');

    await this.prisma.user.update({ where: { id: userId }, data: { isBanned: false } });
    await this.audit.log('user.unbanned', { actorId: adminId, target: userId });
  }
}
