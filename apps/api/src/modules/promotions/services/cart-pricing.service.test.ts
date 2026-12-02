/**
 * Casos CA-2.x del motor de carrito.
 * Fallan hasta que exista CartPricingService con la API esperada.
 */
import { describe, expect, it } from 'vitest';

describe('CartPricingService — CA-2.*', () => {
  it('CA-2.1 promo 3x2 cobra 2 de 3 unidades (qty_charged = 2)', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.1');
  });

  it('CA-2.2 cupón bajo mínimo → BELOW_MINIMUM y missing_amount', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.2');
  });

  it('CA-2.3 cupón 15 % sobre subtotal ya descontado', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.3');
  });

  it('CA-2.4 envío gratis cuando subtotal post-descuentos supera umbral', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.4');
  });

  it('CA-2.5 envío de pago con missing_for_free cuando no llega al umbral', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.5');
  });

  it('CA-2.6 campaña no acumulable → cupón NOT_COMBINABLE', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.6');
  });

  it('CA-2.7 carrito vacío → 400 EMPTY_CART', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService / controlador no implementan aún CA-2.7');
  });

  it('CA-2.8 oferta relámpago agotada → price_list y flash null', async () => {
    const { CartPricingService } = await import('./cart-pricing.service');
    expect(CartPricingService).toBeDefined();
    expect.fail('CartPricingService no implementa aún CA-2.8');
  });
});
