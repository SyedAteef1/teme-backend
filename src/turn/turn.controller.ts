import { Controller, Get, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AgeVerifiedGuard } from '../auth/guards/age-verified.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { TurnService } from './turn.service';

@Controller('turn')
@UseGuards(JwtAuthGuard, AgeVerifiedGuard)
export class TurnController {
  constructor(private readonly turn: TurnService) {}

  /** ICE servers (STUN + ephemeral TURN creds) for the browser's RTCPeerConnection. */
  @Get('credentials')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  credentials(@CurrentUser() user: AuthUser) {
    return this.turn.mintFor(user.id);
  }

  /** Live P2P-vs-relay ratio — the WebRTC cost signal. */
  @Get('stats')
  stats() {
    return this.turn.pathStats();
  }
}
