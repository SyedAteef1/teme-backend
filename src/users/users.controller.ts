import { Controller, Delete, HttpCode, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { clearAuthCookies } from '../auth/cookie.util';
import type { AuthUser } from '../auth/auth.types';
import type { Env } from '../config/env.validation';
import { UsersService } from './users.service';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** GDPR right-to-erasure (DESIGN.md §9.5). Irreversible. */
  @Delete('me')
  @HttpCode(200)
  async deleteMe(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.users.deleteAccount(user.id);
    clearAuthCookies(res, this.config);
    return { ok: true, deleted: true };
  }
}
