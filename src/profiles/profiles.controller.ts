import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../auth/auth.types';
import { upsertProfileSchema, type UpsertProfileDto } from './dto/profile.schema';
import { ProfilesService } from './profiles.service';

@Controller('profiles')
@UseGuards(JwtAuthGuard)
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('me')
  getMine(@CurrentUser() user: AuthUser) {
    return this.profiles.get(user.id);
  }

  @Put('me')
  upsertMine(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(upsertProfileSchema)) dto: UpsertProfileDto,
  ) {
    return this.profiles.upsert(user.id, dto);
  }
}
