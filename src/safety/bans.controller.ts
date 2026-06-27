import { Body, Controller, Delete, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../auth/auth.types';
import { createBanSchema, type CreateBanDto } from './dto/safety.schema';
import { SafetyService } from './safety.service';

@Controller('bans')
@UseGuards(JwtAuthGuard, AdminGuard)
export class BansController {
  constructor(private readonly safety: SafetyService) {}

  @Post()
  @HttpCode(201)
  async ban(
    @CurrentUser() admin: AuthUser,
    @Body(new ZodValidationPipe(createBanSchema)) dto: CreateBanDto,
  ) {
    await this.safety.banUser(admin.id, dto);
    return { ok: true };
  }

  @Delete(':userId')
  @HttpCode(200)
  async unban(@CurrentUser() admin: AuthUser, @Param('userId') userId: string) {
    await this.safety.unbanUser(admin.id, userId);
    return { ok: true };
  }
}
