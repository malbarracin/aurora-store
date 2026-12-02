import { describe, expect, it, vi } from 'vitest';
import { SearchService, type ProductSearchDocument } from './search.service';

function hit(partial: Partial<ProductSearchDocument> & Pick<ProductSearchDocument, 'id' | 'name' | 'slug'>): ProductSearchDocument {
  return {
    description: null,
    price_list: 1000,
    status: 'published',
    category_id: 'cat-1',
    category_slug: 'mujer',
    category_name: 'Mujer',
    featured: false,
    in_stock: true,
    colors: ['negro'],
    sizes: ['38'],
    cover_url: null,
    ...partial,
  };
}

describe('SearchService pricing batch', () => {
  it('calls getFinalPrices once with all hit ids (no N+1 to E4)', async () => {
    const hits = [
      hit({ id: 'p1', name: 'Zapatilla A', slug: 'zapatilla-a' }),
      hit({ id: 'p2', name: 'Zapatilla B', slug: 'zapatilla-b', category_slug: 'hombre', category_name: 'Hombre' }),
    ];
    const search = vi.fn().mockResolvedValue({
      hits,
      estimatedTotalHits: 2,
      facetDistribution: {
        category_slug: { mujer: 1, hombre: 1 },
        colors: { negro: 2 },
        sizes: { '38': 2 },
      },
    });
    const meilisearch = {
      getClient: () => ({
        index: () => ({ search }),
      }),
    };
    const getFinalPrices = vi.fn().mockResolvedValue(
      new Map<string, number | null>([
        ['p1', 900],
        ['p2', null],
      ]),
    );
    const pricing = {
      getFinalPrices,
      getPriceFinal: vi.fn(),
    };

    const service = new SearchService(meilisearch as never, pricing as never);
    const result = await service.search({ q: 'zapatilla' });

    expect(getFinalPrices).toHaveBeenCalledTimes(1);
    expect(getFinalPrices).toHaveBeenCalledWith(['p1', 'p2']);
    expect(pricing.getPriceFinal).not.toHaveBeenCalled();
    expect(result.items[0]?.price_final).toBe(900);
    expect(result.items[1]?.price_final).toBeNull();
  });

  it('buildFilter always includes status=published and quoted filters', () => {
    const service = new SearchService({} as never, {} as never);
    expect(service.buildFilter({})).toEqual(['status = published']);
    expect(service.buildFilter({ category: 'mujer', color: 'ne"gro' })).toEqual([
      'status = published',
      'category_slug = "mujer"',
      'colors = "ne\\"gro"',
    ]);
  });
});
