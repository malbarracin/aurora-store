import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { Controller, HttpCode, Module, Post, UseGuards } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { COUPON_THROTTLE } from '../promotions.constants';
import { CouponThrottleGuard } from './coupon-throttle.guard';

// Los decoradores se aplican como llamadas: el corredor de pruebas no transforma su sintaxis.
class CartController {
  cart() {
    return { ok: true };
  }
}
const cartHandler = Object.getOwnPropertyDescriptor(CartController.prototype, 'cart')!;
Post('cart')(CartController.prototype, 'cart', cartHandler);
HttpCode(200)(CartController.prototype, 'cart', cartHandler);
UseGuards(CouponThrottleGuard)(CartController.prototype, 'cart', cartHandler);
Controller('pricing')(CartController);

// Mismo armado que AppModule: límite general (100 / 60 s) más el propio de la ruta.
class ThrottledModule {}
Module({
  imports: [ThrottlerModule.forRoot({ errorMessage: 'Too Many Requests', throttlers: [{ ttl: 60_000, limit: 100 }] })],
  controllers: [CartController],
  providers: [ { provide: APP_FILTER, useClass: AllExceptionsFilter }, { provide: APP_GUARD, useClass: ThrottlerGuard } ],
})(ThrottledModule);

describe('límite de pedidos con cupón en POST /pricing/cart', () => {
  let app: INestApplication;
  let url: string;

  const post = (body: object) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  beforeAll(async () => {
    app = await NestFactory.create(ThrottledModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/pricing/cart`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('CA-3.8 corta con 429 y Retry-After después de 20 pedidos con coupon_code; sin cupón sigue respondiendo', async () => {
    const statuses: number[] = [];
    for (let index = 0; index < COUPON_THROTTLE.limit; index += 1) {
      statuses.push((await post({ items: [], coupon_code: `PRUEBA${index}` })).status);
    }
    const rejected = await post({ items: [], coupon_code: 'OTRO' });
    const withoutCoupon = await post({ items: [] });

    expect(statuses).toEqual(Array(COUPON_THROTTLE.limit).fill(200));
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get('retry-after')).toBe('60');
    expect(await rejected.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    expect(withoutCoupon.status).toBe(200);
  });
});
