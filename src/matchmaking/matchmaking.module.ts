import { Module } from '@nestjs/common';
import { MatchmakingService } from './matchmaking.service';
import { PresenceController } from './presence.controller';

@Module({
  controllers: [PresenceController],
  providers: [MatchmakingService],
  exports: [MatchmakingService],
})
export class MatchmakingModule {}
