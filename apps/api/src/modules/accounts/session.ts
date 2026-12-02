import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NestMiddleware,
  createParamDecorator,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { NextFunction, Response } from 'express';
import type { Environment } from '../../config/env';
import type { SessionClientDto } from '@aurora/contracts/accounts';

export type ClientPayload = SessionClientDto & { sub: string; refreshTokenId?: string };

export function cookieValue(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const item of header.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0) continue;
    const key = item.slice(0, separator).trim();
    if (key === name) return decodeURIComponent(item.slice(separator + 1).trim());
  }
  return undefined;
}

@Injectable()
export class GuestCookieMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    if (!cookieValue(request, 'guestId')) {
      const guestId = randomUUID();
      response.cookie('guestId', guestId, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 90 * 24 * 60 * 60 * 1000,
      });
      request.headers.cookie = `${request.headers.cookie ? `${request.headers.cookie}; ` : ''}guestId=${guestId}`;
    }
    next();
  }
}

export function signAccessToken(payload: Omit<SessionClientDto, 'id'> & { sub: string; refreshTokenId?: string; iat: number; exp: number }, secret: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const body = encode(payload);
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest();
  return `${header}.${body}.${signature.toString('base64url')}`;
}

export function verifyAccessToken(token: string, secret: string): (ClientPayload & { iat: number; exp: number }) | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  const signature = Buffer.from(parts[2]!, 'base64url');
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as ClientPayload & { iat: number; exp: number };
    if (!payload.sub || typeof payload.email !== 'string' || typeof payload.isEmailVerified !== 'boolean') return undefined;
    if (!Number.isInteger(payload.exp) || payload.exp * 1000 <= Date.now()) return undefined;
    return payload;
  } catch {
    return undefined;
  }
}

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { client?: ClientPayload }>();
    const token = cookieValue(request, 'access_token');
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Iniciá sesión para continuar' });
    const payload = verifyAccessToken(token, this.config.get('JWT_SECRET', { infer: true }) || process.env.JWT_SECRET || '');
    if (!payload) throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Iniciá sesión para continuar' });
    request.client = { sub: payload.sub, id: payload.sub, email: payload.email, isEmailVerified: payload.isEmailVerified, refreshTokenId: payload.refreshTokenId };
    return true;
  }
}

export const CurrentClient = createParamDecorator((_data: unknown, context: ExecutionContext): ClientPayload => {
  const request = context.switchToHttp().getRequest<Request & { client?: ClientPayload }>();
  if (!request.client) throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Iniciá sesión para continuar' });
  return request.client;
});

export const GuestIdParam = createParamDecorator((_data: unknown, context: ExecutionContext): string | undefined =>
  cookieValue(context.switchToHttp().getRequest<Request>(), 'guestId'),
);
