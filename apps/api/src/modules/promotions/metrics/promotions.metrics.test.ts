import { describe, expect, it } from 'vitest';
import { cacheKeyType, PromotionsMetricsService } from './promotions.metrics';

describe('PromotionsMetricsService', () => {
  it('CA-TASK-33 #5 expone las métricas Prometheus pedidas', async () => {
    const metrics = new PromotionsMetricsService();
    metrics.observePricingDuration('products', 12);
    metrics.observePricingDuration('cart', 34);
    metrics.recordCacheHit('product');
    metrics.recordCacheMiss('campaign');
    metrics.recordCouponValidation(true);
    metrics.recordCouponValidation(false);
    metrics.setFlashStockRemaining('flash-1', 42);

    const text = await metrics.metricsText();
    expect(text).toContain('promotions_pricing_duration_ms');
    expect(text).toContain('promotions_cache_hits_total');
    expect(text).toContain('promotions_cache_misses_total');
    expect(text).toContain('promotions_coupon_validations_total');
    expect(text).toContain('promotions_flash_stock_remaining');
    expect(text).toContain('flash_offer_id="flash-1"');
    expect(text).toContain('valid="true"');
    expect(text).toContain('valid="false"');
  });

  it('clasifica claves Redis de pricing', () => {
    expect(cacheKeyType('pricing:product:p1:_')).toBe('product');
    expect(cacheKeyType('pricing:campaign:bf:active:products')).toBe('campaign');
    expect(cacheKeyType('pricing:offers:_')).toBe('offers');
    expect(cacheKeyType('other:key')).toBe('other');
  });
});
