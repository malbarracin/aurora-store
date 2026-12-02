import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('OpenAPI del módulo promotions', () => {
  const openapi = JSON.parse(readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8')) as {
    paths: Record<string, unknown>;
  };

  it('CA-TASK-33 #8 documenta las rutas públicas, admin, internas y métricas', () => {
    for (const path of [
      '/pricing/products',
      '/pricing/cart',
      '/coupons/validate',
      '/campaigns/active',
      '/campaigns/upcoming',
      '/campaigns/{slug}',
      '/offers',
      '/metrics',
      '/admin/discounts',
      '/admin/campaigns',
      '/admin/coupons',
      '/admin/flash-offers',
      '/admin/discounts/import',
      '/admin/pricing/preview',
    ]) {
      expect(openapi.paths[path], `OpenAPI missing ${path}`).toBeDefined();
    }
    expect(openapi.paths['/internal/promotions/flash-stock/decrement']).toBeUndefined();
  });
});
