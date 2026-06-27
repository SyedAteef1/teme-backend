import { JwtService } from '@nestjs/jwt';
import { Socket } from 'socket.io';
import type { JwtPayload } from '../auth/auth.types';

/** Pull the access token from the Socket.IO handshake (auth payload or cookie). */
export function extractToken(socket: Socket): string | null {
  const fromAuth = (socket.handshake.auth as { token?: string } | undefined)?.token;
  if (fromAuth) return fromAuth;

  const cookie = socket.handshake.headers.cookie;
  if (!cookie) return null;
  const match = cookie.split(';').map((c) => c.trim().split('='));
  const entry = match.find(([k]) => k === 'access_token');
  return entry ? decodeURIComponent(entry[1]) : null;
}

/** Verify the token and return its payload, or null if invalid/expired. */
export async function verifySocket(
  socket: Socket,
  jwt: JwtService,
  secret: string,
): Promise<JwtPayload | null> {
  const token = extractToken(socket);
  if (!token) return null;
  try {
    return await jwt.verifyAsync<JwtPayload>(token, { secret });
  } catch {
    return null;
  }
}

/** Strongly-typed handle on the per-connection state we attach to each socket. */
export interface SocketData {
  userId: string;
  email: string;
  ageVerified: boolean;
}
