import type { Facets, ProductCard } from '@aurora/contracts/catalog';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { PRODUCTS_INDEX } from '../catalog.constants';
import type { AutocompleteQueryDto, SearchQueryDto } from '../dto/search-query.dto';
import { MeilisearchIndexService } from './meilisearch-index.service';
import { PricingClient } from './pricing.client';

/** Documento indexado en Meilisearch (índice `products`). */
export interface ProductSearchDocument {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  price_list: number;
  status: string;
  category_id: string;
  category_slug: string;
  category_name: string;
  featured: boolean;
  in_stock: boolean;
  colors: string[];
  sizes: string[];
  cover_url: string | null;
  updated_at?: string;
}

export interface SearchResult {
  items: ProductCard[];
  total: number;
  page: number;
  limit: number;
  facets: Facets;
}

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(MeilisearchIndexService) private readonly meilisearch: MeilisearchIndexService,
    @Inject(PricingClient) private readonly pricing: PricingClient,
  ) {}

  async search(query: SearchQueryDto): Promise<SearchResult> {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const offset = (page - 1) * limit;
    const filter = this.buildFilter(query);

    const started = Date.now();
    const index = this.meilisearch.getClient().index<ProductSearchDocument>(PRODUCTS_INDEX);
    const result = await index.search(query.q, {
      filter,
      facets: ['category_slug', 'colors', 'sizes'],
      limit,
      offset,
      attributesToRetrieve: [
        'id',
        'name',
        'slug',
        'price_list',
        'featured',
        'in_stock',
        'cover_url',
        'category_id',
        'category_slug',
        'category_name',
      ],
    });
    this.logger.log(`catalog search duration_ms=${Date.now() - started} hits=${result.hits.length}`);

    const categoryLabels = await this.resolveCategoryLabels(
      Object.keys(result.facetDistribution?.category_slug ?? {}),
      result.hits,
    );

    const prices = await this.pricing.getFinalPrices(result.hits.map((hit) => hit.id));
    const items = result.hits.map((hit) => this.toProductCard(hit, prices.get(hit.id) ?? null));

    return {
      items,
      total: result.estimatedTotalHits ?? result.hits.length,
      page,
      limit,
      facets: this.toFacets(result.facetDistribution ?? {}, categoryLabels),
    };
  }

  async autocomplete(query: AutocompleteQueryDto): Promise<{ suggestions: string[] }> {
    const index = this.meilisearch.getClient().index<ProductSearchDocument>(PRODUCTS_INDEX);
    const result = await index.search(query.q, {
      filter: ['status = published'],
      limit: 5,
      attributesToRetrieve: ['name'],
    });

    const suggestions = result.hits
      .map((hit) => hit.name)
      .filter((name): name is string => typeof name === 'string' && name.length > 0)
      .slice(0, 5);

    return { suggestions };
  }

  buildFilter(
    query: Pick<SearchQueryDto, 'category' | 'color' | 'size' | 'min_price' | 'max_price' | 'in_stock'>,
  ): string[] {
    const parts: string[] = ['status = published'];

    if (query.category) {
      parts.push(`category_slug = ${this.quote(query.category)}`);
    }
    if (query.color) {
      parts.push(`colors = ${this.quote(query.color)}`);
    }
    if (query.size) {
      parts.push(`sizes = ${this.quote(query.size)}`);
    }
    if (query.in_stock !== undefined) {
      parts.push(`in_stock = ${query.in_stock}`);
    }
    if (query.min_price !== undefined) {
      parts.push(`price_list >= ${query.min_price}`);
    }
    if (query.max_price !== undefined) {
      parts.push(`price_list <= ${query.max_price}`);
    }

    return parts;
  }

  /** Resuelve labels de categoría para todas las facetas, no solo las de la página actual. */
  private async resolveCategoryLabels(
    facetSlugs: string[],
    hits: ProductSearchDocument[],
  ): Promise<Map<string, string>> {
    const labels = new Map<string, string>();
    for (const hit of hits) {
      if (hit.category_slug && hit.category_name) {
        labels.set(hit.category_slug, hit.category_name);
      }
    }

    const missing = facetSlugs.filter((slug) => !labels.has(slug));
    if (missing.length === 0) {
      return labels;
    }

    const index = this.meilisearch.getClient().index<ProductSearchDocument>(PRODUCTS_INDEX);
    await Promise.all(
      missing.map(async (slug) => {
        const sample = await index.search('', {
          filter: [`status = published`, `category_slug = ${this.quote(slug)}`],
          limit: 1,
          attributesToRetrieve: ['category_slug', 'category_name'],
        });
        const hit = sample.hits[0];
        if (hit?.category_slug && hit.category_name) {
          labels.set(hit.category_slug, hit.category_name);
        }
      }),
    );

    return labels;
  }

  private quote(value: string): string {
    return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  }

  private toProductCard(hit: ProductSearchDocument, priceFinal: number | null): ProductCard {
    return {
      id: hit.id,
      name: hit.name,
      slug: hit.slug,
      price_list: hit.price_list,
      price_final: priceFinal,
      featured: hit.featured,
      in_stock: hit.in_stock,
      cover_url: hit.cover_url,
      category: {
        id: hit.category_id,
        name: hit.category_name,
        slug: hit.category_slug,
      },
    };
  }

  private toFacets(
    distribution: Record<string, Record<string, number>>,
    categoryLabels: Map<string, string>,
  ): Facets {
    const categoryDist = distribution.category_slug ?? {};
    const colorDist = distribution.colors ?? {};
    const sizeDist = distribution.sizes ?? {};

    return {
      category: Object.entries(categoryDist).map(([value, count]) => ({
        value,
        label: categoryLabels.get(value) ?? value,
        count,
      })),
      color: Object.entries(colorDist).map(([value, count]) => ({ value, count })),
      size: Object.entries(sizeDist).map(([value, count]) => ({ value, count })),
      price_ranges: [],
    };
  }
}
