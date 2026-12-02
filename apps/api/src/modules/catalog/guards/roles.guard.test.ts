import 'reflect-metadata';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { ROLES_KEY } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';

function createGuard(roles: string[] | undefined): RolesGuard {
  const reflector = {
    getAllAndOverride: () => roles,
  } as unknown as Reflector;
  return new RolesGuard(reflector);
}

function createContext(user?: AuthenticatedRequest['user']) {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  };
}

describe('RolesGuard', () => {
  it('allows when no roles metadata is set', () => {
    const guard = createGuard(undefined);
    expect(guard.canActivate(createContext({ sub: 'u1', role: 'customer' }) as never)).toBe(true);
  });

  it('CA-5.5 rejects customer role with 403 when admin is required', () => {
    const guard = createGuard(['admin']);
    expect(() => guard.canActivate(createContext({ sub: 'u1', role: 'customer' }) as never)).toThrow(
      ForbiddenException,
    );
  });

  it('CA-5.5 allows admin role', () => {
    const guard = createGuard(['admin']);
    expect(guard.canActivate(createContext({ sub: 'admin-1', role: 'admin' }) as never)).toBe(true);
  });

  it('CA-6.1 allows marketing when admin|marketing are required', () => {
    const guard = createGuard(['admin', 'marketing']);
    expect(guard.canActivate(createContext({ sub: 'mkt-1', role: 'marketing' }) as never)).toBe(true);
  });

  it('rejects missing user with 401', () => {
    const guard = createGuard(['admin']);
    expect(() => guard.canActivate(createContext(undefined) as never)).toThrow(UnauthorizedException);
  });

  it('reads roles key constant', () => {
    expect(ROLES_KEY).toBe('roles');
  });
});
