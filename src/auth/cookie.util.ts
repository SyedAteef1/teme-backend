import { CookieOptions, Response } from 'express';
import type { Env } from '../config/env.validation';
import type { ConfigService } from '@nestjs/config';
import type { TokenPair } from './auth.types';

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';

/**
 * httpOnly + Secure + SameSite=strict cookies (DESIGN.md §9.1). The refresh cookie is
 * path-scoped to the refresh endpoint so it's not sent on every request.
 */
function baseOptions(config: ConfigService<Env, true>): CookieOptions {
  const isProd = config.get('NODE_ENV', { infer: true }) === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict',
    domain: config.get('COOKIE_DOMAIN', { infer: true }),
  };
}

export function setAuthCookies(
  res: Response,
  config: ConfigService<Env, true>,
  tokens: TokenPair,
): void {
  const base = baseOptions(config);
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    maxAge: config.get('JWT_ACCESS_TTL', { infer: true }) * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    path: '/api/v1/auth',
    maxAge: config.get('JWT_REFRESH_TTL', { infer: true }) * 1000,
  });
}

export function clearAuthCookies(res: Response, config: ConfigService<Env, true>): void {
  const base = baseOptions(config);
  res.clearCookie(ACCESS_COOKIE, base);
  res.clearCookie(REFRESH_COOKIE, { ...base, path: '/api/v1/auth' });
}
