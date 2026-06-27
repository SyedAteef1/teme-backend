import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MatchmakingModule } from '../matchmaking/matchmaking.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { TurnModule } from '../turn/turn.module';
import type { Env } from '../config/env.validation';
import { RealtimeGateway } from './realtime.gateway';

@Module({
  imports: [
    ProfilesModule,
    MatchmakingModule,
    TurnModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
