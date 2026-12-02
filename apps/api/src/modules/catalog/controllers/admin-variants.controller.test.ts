import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_TOKEN_COOKIE } from '../auth/access-token.cookie';
import { ROLES_KEY } from '../auth/roles.decorator';
import { JwtAuthGuard, type AuthenticatedRequest } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { AdminVariantsController } from './admin-variants.controller';

const secret = 'changeme-jwt-access-secret';

describe('AdminVariantsController auth', () => {
  it('CA-TASK-8 #8 without cookie → 401; customer role → 403', async () => {
    const jwtGuard = new JwtAuthGuard(new JwtService({ secret }));
    const missing = {
      headers: {},
      user: undefined,
    } as AuthenticatedRequest;
    await expect(
      jwtGuard.canActivate({
        switchToHttp: () => ({ getRequest: () => missing }),
      } as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const rolesGuard = new RolesGuard({
      getAllAndOverride: () => ['admin'],
    } as unknown as Reflector);
    expect(() =>
      rolesGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ user: { sub: 'c1', role: 'customer' } }),
        }),
      } as never),
    ).toThrow(ForbiddenException);
  });

  it('CA-TASK-8 #8 admin cookie is accepted by JwtAuthGuard + RolesGuard', async () => {
    const jwt = new JwtService({ secret });
    const token = await jwt.signAsync({ sub: 'admin-1', role: 'admin' });
    const request = {
      headers: { cookie: `${ACCESS_TOKEN_COOKIE}=${token}` },
      user: undefined,
    } as AuthenticatedRequest;
    const jwtGuard = new JwtAuthGuard(jwt);
    await expect(
      jwtGuard.canActivate({
        switchToHttp: () => ({ getRequest: () => request }),
      } as never),
    ).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 'admin-1', role: 'admin' });

    const rolesGuard = new RolesGuard({
      getAllAndOverride: () => ['admin'],
    } as unknown as Reflector);
    expect(
      rolesGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => request }),
      } as never),
    ).toBe(true);
  });

  it('uses JwtAuthGuard, RolesGuard(admin) and CurrentUser for stock adjustments', () => {
    const source = readFileSync(resolve(__dirname, 'admin-variants.controller.ts'), 'utf8');
    expect(source).toContain('JwtAuthGuard');
    expect(source).toContain('RolesGuard');
    expect(source).toContain("@Roles('admin')");
    expect(source).toContain('CurrentUser');
    expect(source).toContain("Controller('admin')");
    expect(source).toMatch(/@Delete\('variants\/:id'\)[\s\S]*?@HttpCode\(204\)/);
    expect(ROLES_KEY).toBe('roles');
  });

  it('delegates variant and stock endpoints to AdminCatalogService', async () => {
    const admin = {
      createVariant: vi.fn().mockResolvedValue({ id: 'v1' }),
      updateVariant: vi.fn().mockResolvedValue({ id: 'v1' }),
      deleteVariant: vi.fn().mockResolvedValue(undefined),
      adjustStock: vi.fn().mockResolvedValue({ adjustment_id: 'a1' }),
    };
    const controller = new AdminVariantsController(admin as never);
    const productId = '11111111-1111-1111-1111-111111111111';
    const variantId = '22222222-2222-2222-2222-222222222222';

    await controller.createVariant(productId, { sku: 'SKU-1', color: 'negro', size: '38' });
    await controller.updateVariant(variantId, { color: 'blanco' });
    await controller.deleteVariant(variantId);
    await controller.adjustStock(variantId, { delta: 2, reason: 'inventario' }, {
      sub: 'admin-1',
      role: 'admin',
    });

    expect(admin.createVariant).toHaveBeenCalledWith(productId, {
      sku: 'SKU-1',
      color: 'negro',
      size: '38',
    });
    expect(admin.updateVariant).toHaveBeenCalledWith(variantId, { color: 'blanco' });
    expect(admin.deleteVariant).toHaveBeenCalledWith(variantId);
    expect(admin.adjustStock).toHaveBeenCalledWith(
      variantId,
      { delta: 2, reason: 'inventario' },
      'admin-1',
    );
  });
});
