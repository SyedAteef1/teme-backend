import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Kicks off / completes the GitHub OAuth dance. */
@Injectable()
export class GithubAuthGuard extends AuthGuard('github') {}

/** Kicks off / completes the Google OAuth dance. */
@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {}
