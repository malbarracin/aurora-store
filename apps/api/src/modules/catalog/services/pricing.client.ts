import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../../config/env';

type E4PriceItem = {
  product_id: string;
  price_final: number;
};

type E4PricesResponse = {
  items?: E4PriceItem[];
  prices?: Record<string, number>;
  price_final?: number | null;
};

/** Timeout E4 según ADR-004. */
const E4_TIMEOUT_MS = 500;

/**
 * Cliente de E4 API para `price_final`.
 * Si `E4_API_URL` está vacío o E4 falla, devuelve `null` por producto (degradación elegante).
 * Contrato asumido: `GET {E4_API_URL}/prices?product_ids=id1,id2`
 * → `{ items: [{ product_id, price_final }] }` o `{ prices: { [product_id]: number } }`.
 * Un solo producto también acepta `{ price_final: number }` en la respuesta.
 */
@Injectable()
export class PricingClient {
  private readonly logger = new Logger(PricingClient.name);

  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  async getPriceFinal(productId: string): Promise<number | null> {
    const prices = await this.getFinalPrices([productId]);
    return prices.get(productId) ?? null;
  }

  async getFinalPrices(productIds: string[]): Promise<Map<string, number | null>> {
    const result = new Map<string, number | null>(productIds.map((id) => [id, null]));
    if (productIds.length === 0) {
      return result;
    }

    let baseUrl = this.config.get('E4_API_URL', { infer: true }).trim();
    while (baseUrl.endsWith('/')) {
      baseUrl = baseUrl.slice(0, -1);
    }
    if (!baseUrl) {
      return result;
    }

    try {
      const url = new URL('/prices', `${baseUrl}/`);
      url.searchParams.set('product_ids', productIds.join(','));

      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(E4_TIMEOUT_MS),
      });

      if (!response.ok) {
        this.logger.warn(`E4 unavailable, returning price_final: null (status=${response.status})`);
        return result;
      }

      const body = (await response.json()) as E4PricesResponse;
      if (body.items) {
        for (const item of body.items) {
          if (result.has(item.product_id) && Number.isFinite(item.price_final)) {
            result.set(item.product_id, item.price_final);
          }
        }
      } else if (body.prices) {
        for (const [productId, price] of Object.entries(body.prices)) {
          if (result.has(productId) && Number.isFinite(price)) {
            result.set(productId, price);
          }
        }
      } else if (productIds.length === 1 && typeof body.price_final === 'number') {
        result.set(productIds[0]!, body.price_final);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      this.logger.warn(`E4 unavailable, returning price_final: null (${message})`);
    }

    return result;
  }
}
