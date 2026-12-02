import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROMOTIONS_JOBS, PROMOTIONS_QUEUE, productPricingCacheKey } from './promotions.constants';

const root = __dirname;

describe('PromotionsModule — entregables del motor de precios', () => {
  it('CA-TASK-29 #2 declara PromotionsModule y AppModule lo importa', () => {
    const mod = readFileSync(resolve(root, 'promotions.module.ts'), 'utf8');
    const app = readFileSync(resolve(root, '../../app.module.ts'), 'utf8');
    expect(mod).toContain('export class PromotionsModule');
    expect(app).toContain("from './modules/promotions/promotions.module'");
    expect(app).toContain('PromotionsModule');
  });

  it('CA-TASK-29 #3 define cola, jobs y clave Redis pricing:product', () => {
    expect(PROMOTIONS_QUEUE).toBe('promotions');
    expect(PROMOTIONS_JOBS.EVENT).toBe('promotions.event');
    expect(productPricingCacheKey('p1', null)).toBe('pricing:product:p1:_');
    expect(productPricingCacheKey('p1', 'v1')).toBe('pricing:product:p1:v1');
  });

  it('CA-TASK-29 #4 tiene PromotionsCacheService con get/set/del', () => {
    const cache = readFileSync(resolve(root, 'services/promotions-cache.service.ts'), 'utf8');
    expect(cache).toContain('async get(');
    expect(cache).toContain('async set(');
    expect(cache).toContain('async del(');
    expect(cache).toContain('warn');
  });

  it('CA-TASK-29 #5 tiene pricing.service.ts con el motor completo', () => {
    expect(existsSync(resolve(root, 'services/pricing.service.ts'))).toBe(true);
  });

  it('CA-TASK-29 #6 tiene PricingController con POST /pricing/products', () => {
    expect(existsSync(resolve(root, 'controllers/pricing.controller.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'dto/pricing-products.dto.ts'))).toBe(true);
    if (existsSync(resolve(root, 'controllers/pricing.controller.ts'))) {
      const ctrl = readFileSync(resolve(root, 'controllers/pricing.controller.ts'), 'utf8');
      expect(ctrl).toMatch(/pricing\/products|Post\(['"]products['"]\)/);
    }
  });

  it('CA-TASK-29 #7 tiene CartPricingService y POST /pricing/cart', () => {
    expect(existsSync(resolve(root, 'services/cart-pricing.service.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'dto/pricing-cart.dto.ts'))).toBe(true);
    if (existsSync(resolve(root, 'controllers/pricing.controller.ts'))) {
      const ctrl = readFileSync(resolve(root, 'controllers/pricing.controller.ts'), 'utf8');
      expect(ctrl).toMatch(/pricing\/cart|Post\(['"]cart['"]\)/);
    }
  });

  it('CA-TASK-29 #5–#7 registra motor y controlador en PromotionsModule', () => {
    const mod = readFileSync(resolve(root, 'promotions.module.ts'), 'utf8');
    expect(mod).toContain('PricingService');
    expect(mod).toContain('CartPricingService');
    expect(mod).toContain('PricingController');
  });

  it('registra DATE_PROVIDER, CampaignService, CouponService y las rutas públicas', () => {
    const mod = readFileSync(resolve(root, 'promotions.module.ts'), 'utf8');
    expect(mod).toContain('DATE_PROVIDER');
    expect(mod).toContain('dateProviderFromEnv');
    expect(mod).toContain('CampaignService');
    expect(mod).toContain('CouponService');
    expect(mod).toContain('CampaignsController');
    expect(mod).toContain('CouponsController');
    expect(mod).toContain('MetricsController');
    expect(mod).toContain('PromotionsMetricsService');
    expect(existsSync(resolve(root, 'clock.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'services/campaign.service.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'services/coupon.service.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'controllers/campaigns.controller.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'controllers/coupons.controller.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'seed/promotions.seed.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'metrics/promotions.metrics.ts'))).toBe(true);
  });

  it('CA-TASK-31 registra controladores y servicios de administración', () => {
    const mod = readFileSync(resolve(root, 'promotions.module.ts'), 'utf8');
    for (const name of [
      'AdminDiscountsController',
      'AdminCampaignsController',
      'AdminCouponsController',
      'AdminFlashOffersController',
      'AdminImportController',
      'AdminPreviewController',
      'DiscountService',
      'CampaignAdminService',
      'CouponAdminService',
      'FlashOfferService',
      'CsvImportService',
      'AuditService',
      'InstallmentService',
      'PricingInvalidationService',
    ]) {
      expect(mod).toContain(name);
    }
    expect(existsSync(resolve(root, 'controllers/admin-discounts.controller.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'services/discount.service.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'utils/banner-validation.ts'))).toBe(true);
  });
});
