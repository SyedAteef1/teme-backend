import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Protects routes; populates req.user from a valid access token. */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}
