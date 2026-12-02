/**
 * Casos CA-1.x del motor de precios.
 * Fallan hasta que exista PricingService con la API esperada.
 */
import { describe, expect, it } from 'vitest';

describe('PricingService — CA-1.*', () => {
  it('CA-1.1 aplica descuento de categoría 20 % con ribbon y breakdown', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    // Implementación: price_list 100000 → price_final 80000, discount_pct 20, ribbon "20 % OFF"
    expect.fail('PricingService no implementa aún CA-1.1');
  });

  it('CA-1.2 elige el mayor entre categoría 20 % y campaña 30 %', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    expect.fail('PricingService no implementa aún CA-1.2');
  });

  it('CA-1.3 sin descuentos deja price_final = price_list', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    expect.fail('PricingService no implementa aún CA-1.3');
  });

  it('CA-1.4 aplica tope 10 % (cap) cuando el descuento supera el piso', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    expect.fail('PricingService no implementa aún CA-1.4 (tope vía motor, no solo applyPriceFloor)');
  });

  it('CA-1.5 batch de 50 ítems responde 50 precios', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    expect.fail('PricingService no implementa aún CA-1.5');
  });

  it('CA-1.6 price_before es null sin historial de 30 días', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    expect.fail('PricingService no implementa aún CA-1.6');
  });

  it('CA-1.7 product_id inexistente devuelve error NOT_FOUND sin cortar el batch', async () => {
    const { PricingService } = await import('./pricing.service');
    expect(PricingService).toBeDefined();
    expect.fail('PricingService no implementa aún CA-1.7');
  });
});
