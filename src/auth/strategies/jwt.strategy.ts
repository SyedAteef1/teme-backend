import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../../users/users.service';
import type { Env } from '../../config/env.validation';
import type { AuthUser, JwtPayload } from '../auth.types';

/** Pull the access token from the httpOnly cookie first, then Authorization: Bearer. */
function cookieOrBearerExtractor(req: Request): string | null {
  const fromCookie = req?.cookies?.['access_token'];
  if (fromCookie) return fromCookie;
  return ExtractJwt.fromAuthHeaderAsBearerToken()(req);
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService<Env, true>,
    private readonly users: UsersService,
  ) {
    super({
      jwtFromRequest: cookieOrBearerExtractor,
      ignoreExpiration: false,
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
    });
  }

  async validate(payload: JwtPayload): Promise<AuthUser> {
    // Re-check the user exists and isn't banned/deleted on every request.
    const user = await this.users.findById(payload.sub);
    if (!user || user.isBanned) throw new UnauthorizedException();
    return { id: user.id, email: user.email, ageVerified: user.ageVerified };
  }
}
