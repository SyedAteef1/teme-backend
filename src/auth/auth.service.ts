import { ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { OAuthProvider, User } from '@prisma/client';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { TokensService } from './tokens.service';
import type { Env } from '../config/env.validation';
import type { JwtPayload, OAuthProfile, TokenPair } from './auth.types';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // argon2id with sane memory/time cost. Tune for your hardware before launch.
  private readonly argonOpts: argon2.Options = {
    type: argon2.argon2id,
    memoryCost: 19_456, // 19 MiB
    timeCost: 2,
    parallelism: 1,
  };

  constructor(
    private readonly users: UsersService,
    private readonly tokens: TokensService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Exchange a Google ID token (obtained by the frontend's OAuth flow) for our session.
   * We re-verify the token with Google and check the audience, so the frontend can't forge it.
   */
  async loginWithGoogleIdToken(idToken: string): Promise<TokenPair> {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );
    if (!res.ok) throw new UnauthorizedException('Invalid Google token');
    const info = (await res.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      name?: string;
      email_verified?: string;
    };
    const clientId = this.config.get('GOOGLE_CLIENT_ID', { infer: true });
    if (!clientId || info.aud !== clientId) {
      throw new UnauthorizedException('Google token audience mismatch');
    }
    if (!info.email || !info.sub) throw new UnauthorizedException('Google token missing identity');

    return this.loginWithOAuth({
      provider: OAuthProvider.google,
      providerId: info.sub,
      email: info.email,
      displayName: info.name || info.email.split('@')[0],
    });
  }

  /**
   * Exchange a GitHub access token (from the frontend's OAuth flow) for our session.
   * We call the GitHub API with the token to verify it and read the user's identity/email.
   */
  async loginWithGitHubAccessToken(accessToken: string): Promise<TokenPair> {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': 'devmatch',
      Accept: 'application/vnd.github+json',
    };
    const uRes = await fetch('https://api.github.com/user', { headers });
    if (!uRes.ok) throw new UnauthorizedException('Invalid GitHub token');
    const u = (await uRes.json()) as { id: number; login: string; name?: string; email?: string };

    let email = u.email;
    if (!email) {
      const eRes = await fetch('https://api.github.com/user/emails', { headers });
      if (eRes.ok) {
        const emails = (await eRes.json()) as {
          email: string;
          primary: boolean;
          verified: boolean;
        }[];
        email = (
          emails.find((e) => e.primary && e.verified) ??
          emails.find((e) => e.verified) ??
          emails[0]
        )?.email;
      }
    }
    if (!email) throw new UnauthorizedException('Could not read a verified email from GitHub');

    return this.loginWithOAuth({
      provider: OAuthProvider.github,
      providerId: String(u.id),
      email,
      displayName: u.name || u.login,
    });
  }

  private payloadFor(user: User): JwtPayload {
    return { sub: user.id, email: user.email, ageVerified: user.ageVerified };
  }

  async register(email: string, password: string): Promise<TokenPair> {
    const existing = await this.users.findByEmail(email);
    if (existing) throw new ConflictException('Email already registered');

    const passwordHash = await argon2.hash(password, this.argonOpts);
    try {
      const user = await this.users.createEmailUser(email, passwordHash);
      this.logger.log(`Registered email user ${user.id}`);
      return this.tokens.issuePair(this.payloadFor(user));
    } catch (err) {
      if (this.users.isPrismaUniqueError(err)) {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
  }

  async login(email: string, password: string): Promise<TokenPair> {
    const user = await this.users.findByEmail(email);
    // Constant-ish failure path: always run a verify to blunt user-enumeration timing.
    if (!user || !user.passwordHash) {
      await argon2.hash(password, this.argonOpts).catch(() => undefined);
      throw new UnauthorizedException('Invalid credentials');
    }

    const ok = await argon2.verify(user.passwordHash, password);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    return this.tokens.issuePair(this.payloadFor(user));
  }

  async loginWithOAuth(profile: OAuthProfile): Promise<TokenPair> {
    const user = await this.users.findOrCreateOAuthUser(profile);
    this.logger.log(`OAuth login ${profile.provider} user ${user.id}`);
    return this.tokens.issuePair(this.payloadFor(user));
  }

  refresh(presentedRefreshToken: string): Promise<TokenPair> {
    // rotate() re-reads the user, so the fresh access token reflects current state.
    return this.tokens.rotate(presentedRefreshToken);
  }

  logout(presentedRefreshToken: string): Promise<void> {
    return this.tokens.revoke(presentedRefreshToken);
  }

  async verifyAge(userId: string): Promise<void> {
    await this.users.markAgeVerified(userId);
    await this.audit.log('age.verified', { actorId: userId, target: userId });
  }

  /** Issue a fresh token pair reflecting the user's current state (e.g. after age verify). */
  async refreshClaimsFor(userId: string): Promise<TokenPair> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    return this.tokens.issuePair(this.payloadFor(user));
  }
}
