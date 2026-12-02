import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import type { Environment } from '../../../../config/env';
import type { ClientPayload } from '../../decorators/current-client.decorator';

const fromCookie = (name: string) => (req: Request): string | null => (req.cookies as Record<string, string> | undefined)?.[name] ?? null;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    super({ jwtFromRequest: ExtractJwt.fromExtractors([fromCookie('access_token')]), secretOrKey: config.get('JWT_SECRET', { infer: true }), algorithms: ['HS256'] });
  }
  validate(payload: { sub: string; email: string; isEmailVerified: boolean; sessionId: string }): ClientPayload {
    return { id: payload.sub, email: payload.email, isEmailVerified: payload.isEmailVerified, sessionId: payload.sessionId };
  }
}
