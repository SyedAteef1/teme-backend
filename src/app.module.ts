import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv, type Env } from './config/env.validation';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ProfilesModule } from './profiles/profiles.module';
import { MatchmakingModule } from './matchmaking/matchmaking.module';
import { RealtimeModule } from './realtime/realtime.module';
import { TurnModule } from './turn/turn.module';
import { AuditModule } from './audit/audit.module';
import { ModerationModule } from './moderation/moderation.module';
import { SlackModule } from './notifications/slack.module';
import { SafetyModule } from './safety/safety.module';
import { AdminModule } from './admin/admin.module';

@Module({
  imports: [
    // Global, validated configuration.
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),

    // Structured JSON logging with request correlation. Pretty in dev.
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        transport:
          process.env.NODE_ENV !== 'production'
            ? { target: 'pino-pretty', options: { singleLine: true } }
            : undefined,
        // Never log secrets / auth material.
        redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        autoLogging: true,
      },
    }),

    // Global baseline rate limiting (DESIGN.md §9.3). Tightened per-route via @Throttle().
    // `skipIf` provides a kill switch (RATE_LIMIT_ENABLED=false) for load/e2e tests.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [{ ttl: 60_000, limit: 120 }],
        skipIf: () => !config.get('RATE_LIMIT_ENABLED', { infer: true }),
      }),
    }),

    // Infrastructure
    PrismaModule,
    RedisModule,

    // Features
    HealthModule,
    AuthModule,
    UsersModule,
    ProfilesModule,
    MatchmakingModule,
    RealtimeModule,
    TurnModule,
    AuditModule,
    ModerationModule,
    SlackModule,
    SafetyModule,
    AdminModule,
  ],
  providers: [
    // Apply baseline rate limiting globally; per-route @Throttle() overrides it.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
