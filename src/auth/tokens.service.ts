import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { Env } from '../config/env.validation';
import type { JwtPayload, TokenPair } from './auth.types';

/**
 * Issues short-lived JWT access tokens + opaque, rotating refresh tokens.
 *
 * Security model (DESIGN.md §9.1):
 *  - Access token: signed JWT, 15 min, carries identity + ageVerified claim.
 *  - Refresh token: 256-bit random opaque string. We store only its SHA-256 hash,
 *    so a DB leak cannot be used to mint sessions. Rotated on every use; reuse of a
 *    revoked token is treated as compromise.
 */
@Injectable()
export class TokensService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async issuePair(payload: JwtPayload): Promise<TokenPair> {
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      expiresIn: this.config.get('JWT_ACCESS_TTL', { infer: true }),
    });

    const refreshToken = randomBytes(48).toString('hex');
    const ttl = this.config.get('JWT_REFRESH_TTL', { infer: true });
    await this.prisma.refreshToken.create({
      data: {
        userId: payload.sub,
        tokenHash: this.hash(refreshToken),
        expiresAt: new Date(Date.now() + ttl * 1000),
      },
    });

    return { accessToken, refreshToken };
  }

  /**
   * Validate a presented refresh token, revoke it, and issue a fresh pair.
   * The new access token reflects the user's *current* state (e.g. ageVerified),
   * so we re-read the user here rather than trusting a caller-supplied payload.
   * Throws if the token is unknown, expired, revoked, or the user is gone.
   */
  async rotate(presented: string): Promise<TokenPair> {
    const tokenHash = this.hash(presented);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !stored ||
      stored.revokedAt ||
      stored.expiresAt < new Date() ||
      stored.user.deletedAt ||
      stored.user.isBanned
    ) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Revoke the consumed token (rotation) before issuing the next one.
    await this.prisma.refreshToken.update({
      where: { tokenHash },
      data: { revokedAt: new Date() },
    });

    const payload: JwtPayload = {
      sub: stored.user.id,
      email: stored.user.email,
      ageVerified: stored.user.ageVerified,
    };
    return this.issuePair(payload);
  }

  /** Revoke a single refresh token (logout). Idempotent. */
  async revoke(presented: string): Promise<void> {
    const tokenHash = this.hash(presented);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revoke every active refresh token for a user (logout-all / account deletion). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
