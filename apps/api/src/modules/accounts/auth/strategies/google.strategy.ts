import { randomBytes } from 'node:crypto';
import { Injectable, CanActivate, ExecutionContext, Inject, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard, PassportStrategy } from '@nestjs/passport';
import { Strategy, Profile } from 'passport-google-oauth20';
import type { Request, Response } from 'express';
import type { Environment } from '../../../../config/env';

export type GoogleProfile = Profile & { _json?: { email_verified?: boolean } };

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    super({
      clientID: config.get('GOOGLE_CLIENT_ID', { infer: true }),
      clientSecret: config.get('GOOGLE_CLIENT_SECRET', { infer: true }),
      callbackURL: config.get('GOOGLE_CALLBACK_URL', { infer: true }),
      scope: ['profile', 'email'],
      state: false,
    });
  }

  validate(_accessToken: string, _refreshToken: string, profile: GoogleProfile, done: (error: unknown, user?: GoogleProfile) => void): void {
    done(null, profile);
  }
}

@Injectable()
export class GoogleStartGuard implements CanActivate {
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const state = randomBytes(16).toString('hex');
    response.cookie('google_oauth_state', state, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/auth/google/callback',
      maxAge: 600_000,
    });
    request.query = { ...request.query, state };
    const params = new URLSearchParams({
      client_id: this.config.get('GOOGLE_CLIENT_ID', { infer: true }),
      redirect_uri: this.config.get('GOOGLE_CALLBACK_URL', { infer: true }),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
    return false;
  }
}

@Injectable()
export class GoogleCallbackGuard extends AuthGuard('google') {
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {
    super();
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const cookies = request.cookies as Record<string, string> | undefined;
    const state = request.query.state;
    if (typeof state !== 'string' || !cookies?.google_oauth_state || state !== cookies.google_oauth_state) {
      response.clearCookie('google_oauth_state', { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth/google/callback' });
      throw new HttpException({ code: 'OAUTH_STATE_INVALID', message: 'Estado OAuth inválido' }, 400);
    }
    response.clearCookie('google_oauth_state', { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth/google/callback' });
    if (request.query.error) {
      response.redirect(`${this.config.get('FRONTEND_URL', { infer: true }).replace(/\/$/, '')}?error=oauth_failed`);
      return false;
    }
    try {
      return await super.canActivate(context) as boolean;
    } catch {
      response.redirect(`${this.config.get('FRONTEND_URL', { infer: true }).replace(/\/$/, '')}?error=oauth_failed`);
      return false;
    }
  }
}
