import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Meilisearch } from 'meilisearch';
import type { Environment } from '../../../config/env';
import {
  PRODUCTS_FILTERABLE_ATTRIBUTES,
  PRODUCTS_INDEX,
  PRODUCTS_SEARCHABLE_ATTRIBUTES,
  PRODUCTS_SORTABLE_ATTRIBUTES,
  PRODUCTS_SYNONYMS,
} from '../catalog.constants';

@Injectable()
export class MeilisearchIndexService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MeilisearchIndexService.name);
  private readonly client: Meilisearch;

  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    this.client = new Meilisearch({
      host: config.get('MEILISEARCH_HOST', { infer: true }),
      apiKey: config.get('MEILISEARCH_API_KEY', { infer: true }),
    });
  }

  getClient(): Meilisearch {
    return this.client;
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureProductsIndex();
  }

  async ensureProductsIndex(): Promise<void> {
    const index = this.client.index(PRODUCTS_INDEX);

    try {
      await this.client.createIndex(PRODUCTS_INDEX, { primaryKey: 'id' }).waitTask();
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      if (code !== 'index_already_exists') {
        throw error;
      }
    }

    await index
      .updateSettings({
        searchableAttributes: [...PRODUCTS_SEARCHABLE_ATTRIBUTES],
        filterableAttributes: [...PRODUCTS_FILTERABLE_ATTRIBUTES],
        sortableAttributes: [...PRODUCTS_SORTABLE_ATTRIBUTES],
        synonyms: PRODUCTS_SYNONYMS,
      })
      .waitTask();

    this.logger.log(`Meilisearch index "${PRODUCTS_INDEX}" configured`);
  }

  async isHealthy(): Promise<boolean> {
    const health = await this.client.health();
    return health.status === 'available';
  }
}
