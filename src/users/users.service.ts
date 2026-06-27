import { Injectable, Logger } from '@nestjs/common';
import { OAuthProvider, Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SlackService } from '../notifications/slack.service';
import type { OAuthProfile } from '../auth/auth.types';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly slack: SlackService,
  ) {}

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { id, deletedAt: null } });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { email, deletedAt: null } });
  }

  async createEmailUser(email: string, passwordHash: string): Promise<User> {
    const user = await this.prisma.user.create({
      data: { email, passwordHash, oauthProvider: OAuthProvider.email },
    });
    this.slack.notifySignup({ email, provider: 'email' });
    return user;
  }

  /** Find an existing OAuth user (or by email) or provision a new one. */
  async findOrCreateOAuthUser(profile: OAuthProfile): Promise<User> {
    const existing = await this.prisma.user.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { oauthProvider: profile.provider, oauthId: profile.providerId },
          { email: profile.email },
        ],
      },
    });
    if (existing) return existing;

    const user = await this.prisma.user.create({
      data: {
        email: profile.email,
        oauthProvider: profile.provider,
        oauthId: profile.providerId,
      },
    });
    // New user → ping Slack (fire-and-forget).
    this.slack.notifySignup({
      email: profile.email,
      displayName: profile.displayName,
      provider: profile.provider,
    });
    return user;
  }

  markAgeVerified(userId: string): Promise<User> {
    return this.prisma.user.update({
      where: { id: userId },
      data: { ageVerified: true },
    });
  }

  /**
   * GDPR erasure (DESIGN.md §9.5). Soft-delete the account, anonymise the email so the
   * unique constraint frees up, drop the profile + refresh tokens. Safety records
   * (reports/bans) are retained per legal-hold but de-identified via the soft delete.
   */
  async deleteAccount(userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.profile.deleteMany({ where: { userId } });
      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: new Date(),
          email: `deleted+${userId}@devmatch.invalid`,
          passwordHash: null,
          oauthId: null,
        },
      });
    });
    await this.audit.log('account.deleted', { actorId: userId, target: userId });
    this.logger.log(`Account ${userId} erased (GDPR)`);
  }

  isPrismaUniqueError(err: unknown): boolean {
    return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
  }
}
