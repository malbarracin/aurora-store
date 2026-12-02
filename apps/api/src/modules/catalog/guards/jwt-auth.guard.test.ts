import 'reflect-metadata';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import { ACCESS_TOKEN_COOKIE } from '../auth/access-token.cookie';
import { JwtAuthGuard, type AuthenticatedRequest } from './jwt-auth.guard';

const secret = 'changeme-jwt-access-secret';

function createGuard(): JwtAuthGuard {
  return new JwtAuthGuard(new JwtService({ secret }));
}

function createContext(cookie?: string) {
  const request = {
    headers: cookie ? { cookie } : {},
    user: undefined,
  } as AuthenticatedRequest;
  return {
    request,
    context: {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    },
  };
}

describe('JwtAuthGuard', () => {
  it('CA-5.5 rejects missing access_token cookie with 401', async () => {
    const guard = createGuard();
    const { context } = createContext();
    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('CA-5.5 accepts a valid access_token cookie and attaches user', async () => {
    const jwt = new JwtService({ secret });
    const token = await jwt.signAsync({ sub: 'admin-1', role: 'admin' });
    const guard = createGuard();
    const { context, request } = createContext(`${ACCESS_TOKEN_COOKIE}=${token}`);
    await expect(guard.canActivate(context as never)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 'admin-1', role: 'admin' });
  });

  it('CA-5.5 rejects an invalid token with 401', async () => {
    const guard = createGuard();
    const { context } = createContext(`${ACCESS_TOKEN_COOKIE}=not-a-jwt`);
    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
