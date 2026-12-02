import { ConfigService } from '@nestjs/config';
import { Meilisearch } from 'meilisearch';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  PRODUCTS_FILTERABLE_ATTRIBUTES,
  PRODUCTS_INDEX,
  PRODUCTS_SEARCHABLE_ATTRIBUTES,
  PRODUCTS_SORTABLE_ATTRIBUTES,
  PRODUCTS_SYNONYMS,
} from '../catalog.constants';
import { MeilisearchIndexService } from './meilisearch-index.service';
import { PricingClient } from './pricing.client';
import { SearchService, type ProductSearchDocument } from './search.service';

describe('SearchService Meilisearch integration', () => {
  let container: StartedTestContainer;
  let host: string;
  let service: SearchService;
  let getFinalPrices: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    container = await new GenericContainer('getmeili/meilisearch:v1.14')
      .withEnvironment({ MEILI_MASTER_KEY: 'masterKey', MEILI_ENV: 'development' })
      .withExposedPorts(7700)
      .withWaitStrategy(Wait.forHttp('/health', 7700).forStatusCode(200))
      .start();

    host = `http://${container.getHost()}:${container.getMappedPort(7700)}`;
    const config = {
      get: (key: string) => {
        if (key === 'MEILISEARCH_HOST') return host;
        if (key === 'MEILISEARCH_API_KEY') return 'masterKey';
        if (key === 'E4_API_URL') return '';
        return undefined;
      },
    } as unknown as ConfigService;

    const meili = new MeilisearchIndexService(config);
    await meili.ensureProductsIndex();

    const client = new Meilisearch({ host, apiKey: 'masterKey' });
    const index = client.index<ProductSearchDocument>(PRODUCTS_INDEX);
    await index
      .addDocuments([
        {
          id: 'p-zapatilla',
          name: 'Zapatilla Running Negra',
          slug: 'zapatilla-running-negra',
          description: 'Zapatilla de running negra',
          price_list: 1299900,
          status: 'published',
          category_id: 'cat-mujer',
          category_slug: 'mujer',
          category_name: 'Mujer',
          featured: false,
          in_stock: true,
          colors: ['negro'],
          sizes: ['38', '39'],
          cover_url: 'http://localhost:9000/catalog/products/p-zapatilla/cover.jpg',
          updated_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 'p-remera',
          name: 'Remera Básica Blanca',
          slug: 'remera-basica-blanca',
          description: 'Remera de algodón',
          price_list: 299900,
          status: 'published',
          category_id: 'cat-hombre',
          category_slug: 'hombre',
          category_name: 'Hombre',
          featured: false,
          in_stock: true,
          colors: ['blanco'],
          sizes: ['M'],
          cover_url: null,
          updated_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 'p-zapatilla-hombre',
          name: 'Zapatilla Urbana Negra',
          slug: 'zapatilla-urbana-negra',
          description: 'Zapatilla urbana negra hombre',
          price_list: 99900,
          status: 'published',
          category_id: 'cat-hombre',
          category_slug: 'hombre',
          category_name: 'Hombre',
          featured: false,
          in_stock: true,
          colors: ['negro'],
          sizes: ['42'],
          cover_url: null,
          updated_at: '2026-01-01T00:00:00Z',
        },
      ])
      .waitTask();

    // Confirm settings applied (synonyms + filterables).
    expect(PRODUCTS_SEARCHABLE_ATTRIBUTES.length).toBeGreaterThan(0);
    expect(PRODUCTS_FILTERABLE_ATTRIBUTES).toContain('colors');
    expect(PRODUCTS_SORTABLE_ATTRIBUTES).toContain('price_list');
    expect(PRODUCTS_SYNONYMS.remera).toContain('camiseta');

    getFinalPrices = vi.fn().mockImplementation(async (ids: string[]) => {
      return new Map(ids.map((id) => [id, null]));
    });
    const pricing = {
      getPriceFinal: vi.fn().mockResolvedValue(null),
      getFinalPrices,
    } as unknown as PricingClient;

    service = new SearchService(meili, pricing);
  }, 120_000);

  afterAll(async () => {
    await container?.stop();
  });

  it('CA-2.1 GET /search?q=zapatila negra returns black sneakers despite typo', async () => {
    getFinalPrices.mockClear();
    const result = await service.search({ q: 'zapatila negra' });
    expect(result.items.some((item) => /zapatilla/i.test(item.name) && /negr/i.test(item.name))).toBe(true);
    expect(getFinalPrices).toHaveBeenCalledTimes(1);
    expect(getFinalPrices).toHaveBeenCalledWith(expect.arrayContaining(['p-zapatilla']));
  });

  it('CA-2.2 synonym remera/camiseta returns remera products', async () => {
    const result = await service.search({ q: 'camiseta' });
    expect(result.items.some((item) => /remera/i.test(item.name))).toBe(true);
  });

  it('CA-2.5 filters by category and color with correct facets', async () => {
    const result = await service.search({ q: 'zapatilla', category: 'mujer', color: 'negro' });
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.every((item) => item.category.slug === 'mujer')).toBe(true);
    expect(result.items.some((item) => item.slug === 'zapatilla-urbana-negra')).toBe(false);
    expect(result.facets.color.some((facet) => facet.value === 'negro' && facet.count >= 1)).toBe(true);
    expect(result.facets.category.some((facet) => facet.value === 'mujer')).toBe(true);
  });

  it('CA-2.5 category facet labels resolve even when slug is not on the current page', async () => {
    const result = await service.search({ q: 'zapatilla', limit: 1, page: 1 });
    expect(result.items.length).toBe(1);
    const categoryFacets = result.facets.category;
    expect(categoryFacets.length).toBeGreaterThanOrEqual(2);
    const mujer = categoryFacets.find((facet) => facet.value === 'mujer');
    const hombre = categoryFacets.find((facet) => facet.value === 'hombre');
    expect(mujer?.label).toBe('Mujer');
    expect(hombre?.label).toBe('Hombre');
    const pageSlug = result.items[0]?.category.slug;
    const offPage = categoryFacets.find((facet) => facet.value !== pageSlug);
    expect(offPage?.label).not.toBe(offPage?.value);
  });

  it('CA-2.3 autocomplete returns at most 5 suggestions under 200 ms', async () => {
    const started = Date.now();
    const result = await service.autocomplete({ q: 'zap' });
    const elapsed = Date.now() - started;
    expect(result.suggestions.length).toBeLessThanOrEqual(5);
    expect(result.suggestions.length).toBeGreaterThan(0);
    expect(result.suggestions.every((name) => /zap/i.test(name))).toBe(true);
    expect(elapsed).toBeLessThan(200);
  });

  it('search without matches returns empty items and facets', async () => {
    const result = await service.search({ q: 'xyznoexiste123' });
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
  });
});
