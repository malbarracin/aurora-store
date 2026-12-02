import { describe, expect, it } from 'vitest';
import {
  PRODUCTS_FILTERABLE_ATTRIBUTES,
  PRODUCTS_INDEX,
  PRODUCTS_SEARCHABLE_ATTRIBUTES,
  PRODUCTS_SORTABLE_ATTRIBUTES,
  PRODUCTS_SYNONYMS,
} from '../catalog.constants';

describe('Meilisearch products index config', () => {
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
});
