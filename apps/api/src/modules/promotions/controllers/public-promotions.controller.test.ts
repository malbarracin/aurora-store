import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { Module, NotFoundException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { COUPON_THROTTLE } from '../promotions.constants';
import { CampaignService } from '../services/campaign.service';
import { CouponService } from '../services/coupon.service';
import { CampaignsController } from './campaigns.controller';
import { CouponsController } from './coupons.controller';

const PRODUCT_ID = '00000000-0000-4000-8000-000000000001';

const coupons = { validate: vi.fn() };
const campaigns = { active: vi.fn(), upcoming: vi.fn(), bySlug: vi.fn(), offers: vi.fn() };

// Mismo armado que AppModule: límite general (100 / 60 s), filtro de errores y los controladores reales.
class PublicPromotionsModule {}
Module({
  imports: [ThrottlerModule.forRoot({ errorMessage: 'Too Many Requests', throttlers: [{ ttl: 60_000, limit: 100 }] })],
  controllers: [CouponsController, CampaignsController],
  providers: [
    { provide: CouponService, useValue: coupons },
    { provide: CampaignService, useValue: campaigns },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})(PublicPromotionsModule);

describe('rutas públicas de cupones, campañas y ofertas (HTTP)', () => {
  let app: INestApplication;
  let base: string;

  const get = (path: string) => fetch(`${base}${path}`);
  const validate = (body: object) =>
    fetch(`${base}/coupons/validate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // Una aplicación por prueba: los contadores del límite de pedidos arrancan en cero.
  beforeEach(async () => {
    vi.clearAllMocks();
    coupons.validate.mockResolvedValue({ valid: false, reason: 'NOT_FOUND' });
    app = await NestFactory.create(PublicPromotionsModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await app.close();
  });

  it('CA-3.8 POST /coupons/validate: 20 pedidos responden y el 21 corta con 429 y Retry-After', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < COUPON_THROTTLE.limit; attempt += 1) {
      statuses.push((await validate({ code: `PRUEBA${attempt}`, subtotal: 700_000 })).status);
    }
    const rejected = await validate({ code: 'OTRO', subtotal: 700_000 });

    expect(statuses).toEqual(Array(COUPON_THROTTLE.limit).fill(200));
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get('retry-after')).toBe('60');
    expect(await rejected.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS', correlationId: expect.any(String) });
    expect(coupons.validate).toHaveBeenCalledTimes(COUPON_THROTTLE.limit);
  });

  it('CA-3.8 el límite de cupones no frena las rutas de campañas', async () => {
    campaigns.active.mockResolvedValue({ items: [] });
    for (let attempt = 0; attempt <= COUPON_THROTTLE.limit; attempt += 1) await validate({ code: 'X1', subtotal: 1 });

    expect((await get('/campaigns/active')).status).toBe(200);
  });

  it('POST /coupons/validate responde 200 con el resultado y le pasa al servicio el pedido validado', async () => {
    coupons.validate.mockResolvedValue({ valid: false, reason: 'BELOW_MINIMUM', missing_amount: 300_000 });

    const response = await validate({ code: ' BFRIDAY30 ', subtotal: 700_000, items: [{ product_id: PRODUCT_ID, quantity: 2 }] });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ valid: false, reason: 'BELOW_MINIMUM', missing_amount: 300_000 });
    expect(coupons.validate).toHaveBeenCalledWith({
      code: 'BFRIDAY30',
      subtotal: 700_000,
      items: [{ product_id: PRODUCT_ID, quantity: 2 }],
    });
  });

  it('POST /coupons/validate rechaza datos inválidos con 400 y el campo que falló', async () => {
    const bodies = [
      { subtotal: 700_000 },
      { code: 'BFRIDAY30' },
      { code: 'BFRIDAY30', subtotal: -1 },
      { code: 'BFRIDAY30', subtotal: 10.5 },
      { code: 'X'.repeat(65), subtotal: 1 },
      { code: 'BFRIDAY30', subtotal: 1, customer_id: 'no-es-uuid' },
      { code: 'BFRIDAY30', subtotal: 1, items: [] },
    ];

    for (const body of bodies) {
      const response = await validate(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'BAD_REQUEST', message: 'Datos del cupón inválidos', details: expect.any(Array) });
    }
    expect(coupons.validate).not.toHaveBeenCalled();
  });

  it('GET /campaigns/active y /campaigns/upcoming no caen en la ruta del slug', async () => {
    campaigns.active.mockResolvedValue({ items: [{ slug: 'black-friday', status: 'active' }] });
    campaigns.upcoming.mockResolvedValue({ items: [] });

    expect(await (await get('/campaigns/active')).json()).toEqual({ items: [{ slug: 'black-friday', status: 'active' }] });
    expect(await (await get('/campaigns/upcoming')).json()).toEqual({ items: [] });
    expect(campaigns.bySlug).not.toHaveBeenCalled();
  });

  it('CA-4.5 GET /campaigns/:slug pide el detalle de ese slug', async () => {
    campaigns.bySlug.mockResolvedValue({ slug: 'black-friday', products: [] });

    const response = await get('/campaigns/black-friday');

    expect(response.status).toBe(200);
    expect(campaigns.bySlug).toHaveBeenCalledWith('black-friday');
  });

  it('CA-4.6 GET /campaigns/:slug de una campaña inexistente → 404 con code NOT_FOUND', async () => {
    campaigns.bySlug.mockRejectedValue(new NotFoundException('Campaña no encontrada'));

    const response = await get('/campaigns/no-existe');

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'NOT_FOUND', message: 'Campaña no encontrada', correlationId: expect.any(String) });
  });

  it('CA-4.7 GET /offers usa página 1 y 20 por página si no se indican, y convierte los que llegan', async () => {
    campaigns.offers.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });

    await get('/offers');
    await get('/offers?page=3&limit=50&category=mujer');

    expect(campaigns.offers).toHaveBeenNthCalledWith(1, { page: 1, limit: 20 });
    expect(campaigns.offers).toHaveBeenNthCalledWith(2, { page: 3, limit: 50, category: 'mujer' });
  });

  it('GET /offers rechaza page, limit o category inválidos con 400', async () => {
    for (const query of ['page=0', 'limit=101', 'limit=abc', 'page=1.5', "category=mujer'%20OR%201=1"]) {
      const response = await get(`/offers?${query}`);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'BAD_REQUEST', message: 'Parámetros de ofertas inválidos' });
    }
    expect(campaigns.offers).not.toHaveBeenCalled();
  });
});
