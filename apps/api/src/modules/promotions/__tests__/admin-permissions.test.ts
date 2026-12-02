import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { Body, Controller, Module, Post, UseGuards } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { Roles } from '../../catalog/auth/roles.decorator';
import { ACCESS_TOKEN_COOKIE } from '../../catalog/auth/access-token.cookie';
import { JwtAuthGuard } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';

const SECRET = 'test-admin-permissions-secret';

// Los decoradores se aplican como llamadas: el corredor de pruebas no transforma su sintaxis.
class AdminDiscountsProbe {
  create(body: unknown) {
    return { ok: true, body };
  }
}
const createHandler = Object.getOwnPropertyDescriptor(AdminDiscountsProbe.prototype, 'create')!;
Post()(AdminDiscountsProbe.prototype, 'create', createHandler);
Body()(AdminDiscountsProbe.prototype, 'create', 0);
UseGuards(JwtAuthGuard, RolesGuard)(AdminDiscountsProbe);
Roles('admin', 'marketing')(AdminDiscountsProbe);
Controller('admin/discounts')(AdminDiscountsProbe);

class AdminPermissionsModule {}
Module({
  imports: [JwtModule.register({ secret: SECRET })],
  controllers: [AdminDiscountsProbe],
  providers: [JwtAuthGuard, RolesGuard, { provide: APP_FILTER, useClass: AllExceptionsFilter }],
})(AdminPermissionsModule);

describe('CA-6.1 permisos de POST /admin/discounts', () => {
  let app: INestApplication;
  let url: string;
  let jwt: JwtService;

  const post = (cookie?: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ type: 'percentage', value: 1000 }),
    });

  beforeAll(async () => {
    app = await NestFactory.create(AdminPermissionsModule, { logger: false });
    jwt = app.get(JwtService);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/admin/discounts`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('CA-6.1 sin JWT responde 401 UNAUTHORIZED', async () => {
    const response = await post();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('CA-6.1 con rol viewer (customer) responde 403 FORBIDDEN', async () => {
    const token = await jwt.signAsync({ sub: '00000000-0000-4000-8000-0000000000c1', role: 'customer' });
    const response = await post(`${ACCESS_TOKEN_COOKIE}=${encodeURIComponent(token)}`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('CA-6.1 con rol marketing responde 201', async () => {
    const token = await jwt.signAsync({ sub: '00000000-0000-4000-8000-0000000000b1', role: 'marketing' });
    const response = await post(`${ACCESS_TOKEN_COOKIE}=${encodeURIComponent(token)}`);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true, body: { type: 'percentage', value: 1000 } });
  });
});
