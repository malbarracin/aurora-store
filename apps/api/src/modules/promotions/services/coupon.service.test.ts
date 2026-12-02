import { Logger } from '@nestjs/common';
import { CouponValidationSchema } from '@aurora/contracts/promotions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CartPricingService } from './cart-pricing.service';
import { CouponService } from './coupon.service';

const NOW = new Date('2026-11-29T15:00:00Z');
const COUPON_ID = '00000000-0000-4000-8000-0000000000c1';
const CUSTOMER_ID = '00000000-0000-4000-8000-0000000000aa';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000001';

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: COUPON_ID,
    code: 'BFRIDAY30',
    type: 'percentage',
    value: 3000,
    min_amount: null,
    max_uses: null,
    max_uses_per_customer: null,
    first_purchase_only: false,
    category_ids: [] as string[],
    starts_at: new Date('2026-11-01T03:00:00Z'),
    expires_at: null,
    active: true,
    uses_count: 0,
    ...overrides,
  };
}

function createService(options: {
  coupon?: object | null;
  /** Usos de este cupón por el cliente. */
  customerUses?: number;
  /** Usos de cualquier cupón por el cliente (su historial de compras). */
  customerHistory?: number;
  cartCoupon?: object | null;
} = {}) {
  const findUnique = vi.fn().mockResolvedValue(options.coupon === undefined ? coupon() : options.coupon);
  const count = vi.fn(async ({ where }: { where: { coupon_id?: string } }) =>
    where.coupon_id ? (options.customerUses ?? 0) : (options.customerHistory ?? 0),
  );
  const priceCart = vi.fn().mockResolvedValue({ coupon: options.cartCoupon ?? null });
  const service = new CouponService(
    { coupon: { findUnique }, couponUse: { count } } as unknown as PrismaService,
    { priceCart } as unknown as CartPricingService,
    { now: () => NOW },
  );
  return { service, findUnique, count, priceCart };
}

describe('CouponService.validate — CA-3.*', () => {
  afterEach(() => vi.restoreAllMocks());

  it('CA-3.1 cupón vigente con monto suficiente → valid con tipo, valor y monto en centavos', async () => {
    const result = await createService().service.validate({ code: 'BFRIDAY30', subtotal: 700_000 });

    expect(result).toEqual({ valid: true, discount_type: 'percentage', discount_value: 3000, discount_amount: 210_000 });
    expect(CouponValidationSchema.safeParse(result).success).toBe(true);
  });

  it('CA-3.1 un cupón de monto fijo no descuenta más que el subtotal y el porcentaje redondea hacia abajo', async () => {
    const fixed = createService({ coupon: coupon({ type: 'fixed_amount', value: 500_000 }) }).service;
    const percentage = createService({ coupon: coupon({ value: 1500 }) }).service;

    expect(await fixed.validate({ code: 'BFRIDAY30', subtotal: 300_000 })).toMatchObject({ valid: true, discount_amount: 300_000 });
    expect(await percentage.validate({ code: 'BFRIDAY30', subtotal: 999 })).toMatchObject({ valid: true, discount_amount: 149 });
  });

  it('CA-3.2 mínimo de $10 000 con subtotal de $7 000 → BELOW_MINIMUM y faltan 300 000 centavos', async () => {
    const { service } = createService({ coupon: coupon({ min_amount: 1_000_000 }) });

    expect(await service.validate({ code: 'BFRIDAY30', subtotal: 700_000 })).toEqual({
      valid: false,
      reason: 'BELOW_MINIMUM',
      missing_amount: 300_000,
    });
  });

  it('CA-3.3 cupón vencido → EXPIRED para quien puede ver cupones y NOT_FOUND en la ruta pública', async () => {
    const { service } = createService({ coupon: coupon({ expires_at: new Date('2026-11-29T14:59:59Z') }) });
    const request = { code: 'BFRIDAY30', subtotal: 700_000 };

    expect(await service.validate(request, { revealExpired: true })).toEqual({ valid: false, reason: 'EXPIRED' });
    expect(await service.validate(request)).toEqual({ valid: false, reason: 'NOT_FOUND' });
  });

  it('CA-3.3 vence en el instante exacto de expires_at', async () => {
    const atLimit = createService({ coupon: coupon({ expires_at: NOW }) }).service;
    const oneSecondLeft = createService({ coupon: coupon({ expires_at: new Date(NOW.getTime() + 1000) }) }).service;
    const request = { code: 'BFRIDAY30', subtotal: 700_000 };

    expect(await atLimit.validate(request, { revealExpired: true })).toMatchObject({ reason: 'EXPIRED' });
    expect(await oneSecondLeft.validate(request)).toMatchObject({ valid: true });
  });

  it('CA-3.4 usos totales agotados → MAX_USES_REACHED', async () => {
    const { service } = createService({ coupon: coupon({ max_uses: 100, uses_count: 100 }) });

    expect(await service.validate({ code: 'BFRIDAY30', subtotal: 700_000 })).toEqual({ valid: false, reason: 'MAX_USES_REACHED' });
  });

  it('CA-3.5 el cliente ya lo usó el máximo de veces → CUSTOMER_MAX_USES_REACHED', async () => {
    const { service, count } = createService({ coupon: coupon({ max_uses_per_customer: 1 }), customerUses: 1 });

    expect(await service.validate({ code: 'BFRIDAY30', subtotal: 700_000, customer_id: CUSTOMER_ID })).toEqual({
      valid: false,
      reason: 'CUSTOMER_MAX_USES_REACHED',
    });
    expect(count).toHaveBeenCalledWith({ where: { coupon_id: COUPON_ID, customer_id: CUSTOMER_ID } });
  });

  it('CA-3.5 con usos por cliente disponibles sigue siendo válido', async () => {
    const { service } = createService({ coupon: coupon({ max_uses_per_customer: 2 }), customerUses: 1 });

    expect(await service.validate({ code: 'BFRIDAY30', subtotal: 700_000, customer_id: CUSTOMER_ID })).toMatchObject({ valid: true });
  });

  it('CA-3.6 cupón de primera compra para un cliente con historial → FIRST_PURCHASE_ONLY', async () => {
    const withHistory = createService({ coupon: coupon({ first_purchase_only: true }), customerHistory: 2 }).service;
    const firstTime = createService({ coupon: coupon({ first_purchase_only: true }), customerHistory: 0 }).service;
    const request = { code: 'BFRIDAY30', subtotal: 700_000, customer_id: CUSTOMER_ID };

    expect(await withHistory.validate(request)).toEqual({ valid: false, reason: 'FIRST_PURCHASE_ONLY' });
    expect(await firstTime.validate(request)).toMatchObject({ valid: true });
  });

  it('sin customer_id no consulta usos por cliente ni historial', async () => {
    const { service, count } = createService({ coupon: coupon({ max_uses_per_customer: 1, first_purchase_only: true }) });

    expect(await service.validate({ code: 'BFRIDAY30', subtotal: 700_000 })).toMatchObject({ valid: true });
    expect(count).not.toHaveBeenCalled();
  });

  it('CA-3.7 código inexistente → NOT_FOUND', async () => {
    const { service } = createService({ coupon: null });

    expect(await service.validate({ code: 'NOEXISTE', subtotal: 700_000 })).toEqual({ valid: false, reason: 'NOT_FOUND' });
  });

  it('respuesta uniforme: inexistente, inactivo, sin empezar y vencido responden lo mismo', async () => {
    const cases = [
      null,
      coupon({ active: false }),
      coupon({ starts_at: new Date('2026-12-01T03:00:00Z') }),
      coupon({ expires_at: new Date('2026-11-01T03:00:00Z') }),
    ];

    for (const row of cases) {
      const { service } = createService({ coupon: row });
      expect(await service.validate({ code: 'BFRIDAY30', subtotal: 700_000 })).toEqual({ valid: false, reason: 'NOT_FOUND' });
    }
  });

  it('busca el código sin distinguir mayúsculas ni espacios', async () => {
    const { service, findUnique } = createService();

    await service.validate({ code: '  bfriday30 ', subtotal: 700_000 });

    expect(findUnique).toHaveBeenCalledWith({ where: { code: 'BFRIDAY30' } });
  });

  it('NOT_COMBINABLE y NO_ELIGIBLE_ITEMS: con ítems decide el carrito, calculado para el reloj inyectado', async () => {
    const items = [{ product_id: PRODUCT_ID, quantity: 1 }];
    const request = { code: 'bfriday30', subtotal: 700_000, items };

    for (const reason of ['NOT_COMBINABLE', 'NO_ELIGIBLE_ITEMS'] as const) {
      const { service, priceCart } = createService({ cartCoupon: { code: 'BFRIDAY30', applied: false, reason } });
      expect(await service.validate(request)).toEqual({ valid: false, reason });
      expect(priceCart).toHaveBeenCalledWith({ items, coupon_code: 'BFRIDAY30' }, { at: NOW });
    }
  });

  it('con ítems el monto y lo que falta salen del carrito, no del subtotal enviado', async () => {
    const items = [{ product_id: PRODUCT_ID, quantity: 2 }];
    const applied = createService({ cartCoupon: { code: 'BFRIDAY30', applied: true, discount_amount: 90_000 } }).service;
    const below = createService({
      cartCoupon: { code: 'BFRIDAY30', applied: false, reason: 'BELOW_MINIMUM', missing_amount: 50_000 },
    }).service;

    expect(await applied.validate({ code: 'BFRIDAY30', subtotal: 1, items })).toEqual({
      valid: true,
      discount_type: 'percentage',
      discount_value: 3000,
      discount_amount: 90_000,
    });
    expect(await below.validate({ code: 'BFRIDAY30', subtotal: 9_999_999, items })).toEqual({
      valid: false,
      reason: 'BELOW_MINIMUM',
      missing_amount: 50_000,
    });
  });

  it('los límites del cupón se comprueban antes de calcular el carrito', async () => {
    const { service, priceCart } = createService({ coupon: coupon({ max_uses: 1, uses_count: 1 }) });

    await service.validate({ code: 'BFRIDAY30', subtotal: 700_000, items: [{ product_id: PRODUCT_ID, quantity: 1 }] });

    expect(priceCart).not.toHaveBeenCalled();
  });

  it('CA-TASK-33 #7 no loguea coupon_code ni customer_id en texto libre', async () => {
    const debug = vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    const { service } = createService({ coupon: coupon({ max_uses_per_customer: 1 }), customerUses: 1 });

    await service.validate({ code: 'BFRIDAY30', subtotal: 700_000, customer_id: CUSTOMER_ID });

    const logged = JSON.stringify(debug.mock.calls);
    expect(logged).toContain('CUSTOMER_MAX_USES_REACHED');
    expect(logged).not.toContain('BFRIDAY30');
    expect(logged).not.toContain(CUSTOMER_ID);
    expect(logged).not.toContain('coupon_code');
    expect(logged).not.toContain('customer_id');
    debug.mockRestore();
  });
});
