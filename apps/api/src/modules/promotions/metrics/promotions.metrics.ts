import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** Registro Prometheus del módulo de promociones (y del endpoint `/metrics`). */
export const promotionsRegistry = new Registry();

let defaultsCollected = false;

function ensureDefaultMetrics(): void {
  if (defaultsCollected) return;
  collectDefaultMetrics({ register: promotionsRegistry });
  defaultsCollected = true;
}

function histogram(name: string, help: string, labelNames: readonly string[], buckets: number[]): Histogram {
  const existing = promotionsRegistry.getSingleMetric(name);
  if (existing) return existing as Histogram;
  return new Histogram({ name, help, labelNames: [...labelNames], buckets, registers: [promotionsRegistry] });
}

function counter(name: string, help: string, labelNames: readonly string[]): Counter {
  const existing = promotionsRegistry.getSingleMetric(name);
  if (existing) return existing as Counter;
  return new Counter({ name, help, labelNames: [...labelNames], registers: [promotionsRegistry] });
}

function gauge(name: string, help: string, labelNames: readonly string[]): Gauge {
  const existing = promotionsRegistry.getSingleMetric(name);
  if (existing) return existing as Gauge;
  return new Gauge({ name, help, labelNames: [...labelNames], registers: [promotionsRegistry] });
}

const pricingDuration = histogram(
  'promotions_pricing_duration_ms',
  'Latencia del cálculo de precios en milisegundos',
  ['endpoint'],
  [5, 10, 25, 50, 100, 200, 500, 1000, 2000],
);

const cacheHits = counter('promotions_cache_hits_total', 'Aciertos de la caché Redis de promociones', ['key_type']);
const cacheMisses = counter('promotions_cache_misses_total', 'Fallos de la caché Redis de promociones', ['key_type']);
const couponValidations = counter('promotions_coupon_validations_total', 'Validaciones de cupón por resultado', ['valid']);
const flashStockRemaining = gauge(
  'promotions_flash_stock_remaining',
  'Unidades restantes de una oferta relámpago',
  ['flash_offer_id'],
);

export type PricingEndpoint = 'products' | 'cart';
export type CacheKeyType = 'product' | 'campaign' | 'offers' | 'other';

@Injectable()
export class PromotionsMetricsService {
  constructor() {
    ensureDefaultMetrics();
  }

  observePricingDuration(endpoint: PricingEndpoint, durationMs: number): void {
    pricingDuration.observe({ endpoint }, durationMs);
  }

  recordCacheHit(keyType: CacheKeyType): void {
    cacheHits.inc({ key_type: keyType });
  }

  recordCacheMiss(keyType: CacheKeyType): void {
    cacheMisses.inc({ key_type: keyType });
  }

  recordCouponValidation(valid: boolean): void {
    couponValidations.inc({ valid: valid ? 'true' : 'false' });
  }

  setFlashStockRemaining(flashOfferId: string, remaining: number): void {
    flashStockRemaining.set({ flash_offer_id: flashOfferId }, remaining);
  }

  async metricsText(): Promise<string> {
    ensureDefaultMetrics();
    return promotionsRegistry.metrics();
  }

  contentType(): string {
    return promotionsRegistry.contentType;
  }
}

/** Clasifica la clave Redis para las etiquetas de métricas de caché. */
export function cacheKeyType(key: string): CacheKeyType {
  if (key.startsWith('pricing:product:')) return 'product';
  if (key.startsWith('pricing:campaign:')) return 'campaign';
  if (key.startsWith('pricing:offers:')) return 'offers';
  return 'other';
}
