import type { OAuthProvider } from '@prisma/client';

/** Decoded JWT access-token payload. */
export interface JwtPayload {
  sub: string; // user id
  email: string;
  ageVerified: boolean;
}

/** Shape attached to req.user after JWT validation. */
export interface AuthUser {
  id: string;
  email: string;
  ageVerified: boolean;
}

/** Normalised profile coming back from an OAuth provider. */
export interface OAuthProfile {
  provider: OAuthProvider;
  providerId: string;
  email: string;
  displayName: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}
