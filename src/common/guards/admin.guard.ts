import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import type { AuthUser } from '../../auth/auth.types';
import type { Env } from '../../config/env.validation';

/**
 * Allows only users whose email is in ADMIN_EMAILS. Must run after JwtAuthGuard.
 * Keeps admin authority out of the DB schema for now (DESIGN.md §13 left roles open).
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Env, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const admins = this.config.get('ADMIN_EMAILS', { infer: true });
    if (!req.user || !admins.includes(req.user.email.toLowerCase())) {
      throw new ForbiddenException('Admin only');
    }
    return true;
  }
}
