import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { Env } from '../config/env.validation';
import { AuthService } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { credentialsSchema, type CredentialsDto } from './dto/auth.schema';
import { GithubAuthGuard, GoogleAuthGuard } from './guards/oauth.guards';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './cookie.util';
import type { AuthUser, OAuthProfile } from './auth.types';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ── Email / password ──────────────────────────────────────

  @Post('register')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @HttpCode(201)
  async register(
    @Body(new ZodValidationPipe(credentialsSchema)) dto: CredentialsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.auth.register(dto.email, dto.password);
    setAuthCookies(res, this.config, tokens);
    // Tokens are also returned in the body so a cross-origin SPA can use bearer auth.
    return { ok: true, ...tokens };
  }

  @Post('login')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(credentialsSchema)) dto: CredentialsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.auth.login(dto.email, dto.password);
    setAuthCookies(res, this.config, tokens);
    return { ok: true, ...tokens };
  }

  // ── Session lifecycle ─────────────────────────────────────

  @Post('refresh')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { refreshToken?: string },
  ) {
    // Accept the refresh token from the cookie (same-origin) or the body (bearer SPA).
    const token = req.cookies?.[REFRESH_COOKIE] ?? body?.refreshToken;
    if (!token) throw new UnauthorizedException('No refresh token');
    const tokens = await this.auth.refresh(token);
    setAuthCookies(res, this.config, tokens);
    return { ok: true, ...tokens };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { refreshToken?: string },
  ) {
    const token = req.cookies?.[REFRESH_COOKIE] ?? body?.refreshToken;
    if (token) await this.auth.logout(token);
    clearAuthCookies(res, this.config);
    return { ok: true };
  }

  // ── Identity ──────────────────────────────────────────────

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /** Age gate (18+). Self-attestation for MVP — see DESIGN.md §13 open question #1. */
  @Post('verify-age')
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  async verifyAge(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.verifyAge(user.id);
    // Mint a fresh access token so the ageVerified claim updates immediately.
    const tokens = await this.auth.refreshClaimsFor(user.id);
    setAuthCookies(res, this.config, tokens);
    return { ok: true, ageVerified: true };
  }

  // ── External OAuth (frontend-driven): exchange a verified Google token for our session ──
  @Post('external/google')
  @HttpCode(200)
  async externalGoogle(
    @Body() body: { idToken?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!body?.idToken) throw new UnauthorizedException('Missing idToken');
    const tokens = await this.auth.loginWithGoogleIdToken(body.idToken);
    setAuthCookies(res, this.config, tokens);
    return { ok: true, ...tokens };
  }

  @Post('external/github')
  @HttpCode(200)
  async externalGithub(
    @Body() body: { accessToken?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!body?.accessToken) throw new UnauthorizedException('Missing accessToken');
    const tokens = await this.auth.loginWithGitHubAccessToken(body.accessToken);
    setAuthCookies(res, this.config, tokens);
    return { ok: true, ...tokens };
  }

  // ── OAuth: GitHub ─────────────────────────────────────────

  @Get('github')
  @UseGuards(GithubAuthGuard)
  githubStart() {
    // Guard redirects to GitHub.
  }

  @Get('github/callback')
  @UseGuards(GithubAuthGuard)
  async githubCallback(@Req() req: Request, @Res() res: Response) {
    await this.completeOAuth(req, res);
  }

  // ── OAuth: Google ─────────────────────────────────────────

  @Get('google')
  @UseGuards(GoogleAuthGuard)
  googleStart() {
    // Guard redirects to Google.
  }

  @Get('google/callback')
  @UseGuards(GoogleAuthGuard)
  async googleCallback(@Req() req: Request, @Res() res: Response) {
    await this.completeOAuth(req, res);
  }

  private async completeOAuth(req: Request, res: Response): Promise<void> {
    const profile = req.user as OAuthProfile | undefined;
    if (!profile) {
      res.redirect(this.config.get('OAUTH_FAILURE_REDIRECT', { infer: true }));
      return;
    }
    const tokens = await this.auth.loginWithOAuth(profile);
    setAuthCookies(res, this.config, tokens);
    // Hand tokens to the SPA via the URL fragment (never sent to a server, stripped on arrival)
    // so a cross-origin bearer-token frontend can persist the session.
    const base = this.config.get('OAUTH_SUCCESS_REDIRECT', { infer: true });
    const frag = `#accessToken=${encodeURIComponent(tokens.accessToken)}&refreshToken=${encodeURIComponent(tokens.refreshToken)}`;
    res.redirect(`${base}${frag}`);
  }
}
