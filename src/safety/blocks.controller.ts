import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../auth/auth.types';
import { createBlockSchema, type CreateBlockDto } from './dto/safety.schema';
import { SafetyService } from './safety.service';

@Controller('blocks')
@UseGuards(JwtAuthGuard)
export class BlocksController {
  constructor(private readonly safety: SafetyService) {}

  /** Block a user — they'll never be matched with you again (enforced in matchmaking). */
  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createBlockSchema)) dto: CreateBlockDto,
  ) {
    await this.safety.createBlock(user.id, dto.blockedId);
    return { ok: true };
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.safety.listBlocks(user.id);
  }

  @Delete(':blockedId')
  @HttpCode(200)
  async remove(@CurrentUser() user: AuthUser, @Param('blockedId') blockedId: string) {
    await this.safety.removeBlock(user.id, blockedId);
    return { ok: true };
  }
}
