import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../../config/env';

interface E4PriceResponse {
  price_final?: number | null;
}

/**
 * Cliente de E4 API para price_final.
 * Si E4_API_URL está vacío o la llamada falla, devuelve null (degradación elegante).
 */
@Injectable()
export class PricingClient {
  private readonly logger = new Logger(PricingClient.name);

  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  async getPriceFinal(productId: string): Promise<number | null> {
    const baseUrl = this.config.get('E4_API_URL', { infer: true }).trim().replace(/\/+$/, '');
    if (!baseUrl) {
      return null;
    }

    try {
      const response = await fetch(`${baseUrl}/prices/${encodeURIComponent(productId)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) {
        this.logger.warn(`E4 unavailable, returning price_final: null (product_id=${productId}, status=${response.status})`);
        return null;
      }
      const body = (await response.json()) as E4PriceResponse;
      return typeof body.price_final === 'number' ? body.price_final : null;
    } catch {
      this.logger.warn(`E4 unavailable, returning price_final: null (product_id=${productId})`);
      return null;
    }
  }
}
