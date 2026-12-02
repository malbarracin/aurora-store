import 'reflect-metadata';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import { INTERNAL_TOKEN_HEADER, InternalTokenGuard } from './internal-token.guard';

function createGuard(secret: string): InternalTokenGuard {
  const config = {
    get: () => secret,
  } as unknown as ConfigService;
  return new InternalTokenGuard(config);
}

function createContext(token: string | undefined) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: token === undefined ? {} : { [INTERNAL_TOKEN_HEADER]: token },
      }),
    }),
  };
}

describe('InternalTokenGuard', () => {
  const secret = 'changeme-internal-secret';

  it('CA-TASK-4 #3 accepts a valid X-Internal-Token', () => {
    const guard = createGuard(secret);
    expect(guard.canActivate(createContext(secret) as never)).toBe(true);
  });

  it('CA-TASK-4 #3 rejects a missing X-Internal-Token with 401', () => {
    const guard = createGuard(secret);
    expect(() => guard.canActivate(createContext(undefined) as never)).toThrow(UnauthorizedException);
  });

  it('CA-TASK-4 #3 rejects an invalid X-Internal-Token with 401', () => {
    const guard = createGuard(secret);
    expect(() => guard.canActivate(createContext('wrong-secret') as never)).toThrow(UnauthorizedException);
  });

  it('CA-TASK-4 #3 accepts X-Internal-Token when the header arrives as an array', () => {
    const guard = createGuard(secret);
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { [INTERNAL_TOKEN_HEADER]: [secret] },
        }),
      }),
    };
    expect(guard.canActivate(context as never)).toBe(true);
  });
});
