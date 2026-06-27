import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Request } from 'express';
import type { AuthUser } from '../auth.types';

/**
 * Blocks access until the user has passed the 18+ age gate (DESIGN.md §9.5).
 * Apply to matchmaking / signaling routes — never let an unverified account match.
 * Must run after JwtAuthGuard so req.user is populated.
 */
@Injectable()
export class AgeVerifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (!req.user?.ageVerified) {
      throw new ForbiddenException('Age verification (18+) required');
    }
    return true;
  }
}
