import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRODUCTS_FILTERABLE_ATTRIBUTES,
  PRODUCTS_INDEX,
  PRODUCTS_SEARCHABLE_ATTRIBUTES,
  PRODUCTS_SORTABLE_ATTRIBUTES,
  PRODUCTS_SYNONYMS,
} from '../catalog.constants';

const waitTask = vi.fn().mockResolvedValue(undefined);
const updateSettings = vi.fn(() => ({ waitTask }));
const createIndex = vi.fn(() => ({ waitTask }));
const indexFn = vi.fn(() => ({ updateSettings }));
const health = vi.fn().mockResolvedValue({ status: 'available' });

vi.mock('meilisearch', () => ({
  Meilisearch: vi.fn().mockImplementation(function MeilisearchMock(this: {
    createIndex: typeof createIndex;
    index: typeof indexFn;
    health: typeof health;
  }) {
    this.createIndex = createIndex;
    this.index = indexFn;
    this.health = health;
  }),
}));

import { ConfigService } from '@nestjs/config';
import { MeilisearchIndexService } from './meilisearch-index.service';

describe('Meilisearch products index config', () => {
  beforeEach(() => {
    waitTask.mockClear();
    updateSettings.mockClear();
    createIndex.mockClear();
    indexFn.mockClear();
    health.mockClear();
  });

  it('CA-TASK-4 #4 configures searchable, filterable, sortable attributes and remera/camiseta synonyms', () => {
    expect(PRODUCTS_INDEX).toBe('products');
    expect([...PRODUCTS_SEARCHABLE_ATTRIBUTES]).toEqual([
      'name',
      'description',
      'category_name',
      'colors',
      'sizes',
    ]);
    expect([...PRODUCTS_FILTERABLE_ATTRIBUTES]).toEqual([
      'status',
      'category_id',
      'category_slug',
      'colors',
      'sizes',
      'in_stock',
      'price_list',
      'featured',
    ]);
    expect([...PRODUCTS_SORTABLE_ATTRIBUTES]).toEqual(['price_list', 'updated_at']);
    expect(PRODUCTS_SYNONYMS).toEqual({
      remera: ['camiseta'],
      camiseta: ['remera'],
    });
  });

  it('CA-TASK-4 #4 ensureProductsIndex creates products index and applies settings', async () => {
    const config = {
      get: (key: string) => {
        if (key === 'MEILISEARCH_HOST') return 'http://127.0.0.1:7700';
        if (key === 'MEILISEARCH_API_KEY') return 'masterKey';
        return undefined;
      },
    } as unknown as ConfigService;

    const service = new MeilisearchIndexService(config);
    await service.ensureProductsIndex();

    expect(createIndex).toHaveBeenCalledWith(PRODUCTS_INDEX, { primaryKey: 'id' });
    expect(indexFn).toHaveBeenCalledWith(PRODUCTS_INDEX);
    expect(updateSettings).toHaveBeenCalledWith({
      searchableAttributes: [...PRODUCTS_SEARCHABLE_ATTRIBUTES],
      filterableAttributes: [...PRODUCTS_FILTERABLE_ATTRIBUTES],
      sortableAttributes: [...PRODUCTS_SORTABLE_ATTRIBUTES],
      synonyms: PRODUCTS_SYNONYMS,
    });
  });

  it('CA-TASK-4 #4 ensureProductsIndex tolerates index_already_exists', async () => {
    createIndex.mockImplementationOnce(() => ({
      waitTask: vi.fn().mockRejectedValue({ code: 'index_already_exists' }),
    }));

    const config = {
      get: (key: string) => {
        if (key === 'MEILISEARCH_HOST') return 'http://127.0.0.1:7700';
        if (key === 'MEILISEARCH_API_KEY') return 'masterKey';
        return undefined;
      },
    } as unknown as ConfigService;

    const service = new MeilisearchIndexService(config);
    await expect(service.ensureProductsIndex()).resolves.toBeUndefined();
    expect(updateSettings).toHaveBeenCalled();
  });

  it('CA-TASK-4 #7 isHealthy is true when Meilisearch status is available', async () => {
    const config = {
      get: (key: string) => {
        if (key === 'MEILISEARCH_HOST') return 'http://127.0.0.1:7700';
        if (key === 'MEILISEARCH_API_KEY') return 'masterKey';
        return undefined;
      },
    } as unknown as ConfigService;

    const service = new MeilisearchIndexService(config);
    await expect(service.isHealthy()).resolves.toBe(true);
  });
});
