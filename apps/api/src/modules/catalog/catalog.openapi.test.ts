import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Catalog OpenAPI product detail and search', () => {
  const openapi = JSON.parse(readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8')) as {
    paths: Record<string, unknown>;
  };

  it('documents GET /products/{slug}, /search and /search/autocomplete', () => {
    expect(openapi.paths['/products/{slug}']).toBeDefined();
    expect(openapi.paths['/search']).toBeDefined();
    expect(openapi.paths['/search/autocomplete']).toBeDefined();

    const searchParams = (
      openapi.paths['/search'] as {
        get: { parameters: Array<{ name: string }> };
      }
    ).get.parameters.map((param) => param.name);
    expect(searchParams).toContain('in_stock');
    expect(searchParams).not.toContain('collection');
  });
});
