import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ReportStatus } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../auth/auth.types';
import {
  createReportSchema,
  reviewReportSchema,
  type CreateReportDto,
  type ReviewReportDto,
} from './dto/safety.schema';
import { SafetyService } from './safety.service';

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly safety: SafetyService) {}

  /** Report another user (harassment, NSFW, etc.). Rate-limited against report spam. */
  @Post()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(201)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createReportSchema)) dto: CreateReportDto,
  ) {
    return this.safety.createReport(user.id, dto);
  }

  // ── Admin moderation queue ──
  @Get()
  @UseGuards(AdminGuard)
  list(@Query('status') status?: ReportStatus) {
    return this.safety.listReports(status);
  }

  @Patch(':id')
  @UseGuards(AdminGuard)
  review(
    @CurrentUser() admin: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewReportSchema)) dto: ReviewReportDto,
  ) {
    return this.safety.reviewReport(admin.id, id, dto.status);
  }
}
