import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MatchmakingModule } from '../matchmaking/matchmaking.module';
import { BansController } from './bans.controller';
import { BlocksController } from './blocks.controller';
import { ReportsController } from './reports.controller';
import { SafetyService } from './safety.service';

@Module({
  imports: [MatchmakingModule, AuthModule],
  controllers: [ReportsController, BlocksController, BansController],
  providers: [SafetyService],
  exports: [SafetyService],
})
export class SafetyModule {}
