import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { OAuthProvider } from '@prisma/client';
import { Profile, Strategy } from 'passport-github2';
import type { Env } from '../../config/env.validation';
import type { OAuthProfile } from '../auth.types';

@Injectable()
export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(config: ConfigService<Env, true>) {
    super({
      clientID: config.get('GITHUB_CLIENT_ID', { infer: true }) ?? 'missing',
      clientSecret: config.get('GITHUB_CLIENT_SECRET', { infer: true }) ?? 'missing',
      callbackURL:
        config.get('GITHUB_CALLBACK_URL', { infer: true }) ??
        'http://localhost:3000/api/v1/auth/github/callback',
      scope: ['user:email'],
    });
  }

  validate(_accessToken: string, _refreshToken: string, profile: Profile): OAuthProfile {
    const email = profile.emails?.[0]?.value;
    if (!email) {
      throw new Error('GitHub account has no public email; cannot complete sign-in');
    }
    return {
      provider: OAuthProvider.github,
      providerId: profile.id,
      email,
      displayName: profile.displayName || profile.username || email.split('@')[0],
    };
  }
}
