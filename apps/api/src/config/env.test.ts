import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env';

const valid = {
  DATABASE_URL: 'postgresql://user:password@localhost/db',
  REDIS_URL: 'redis://localhost:6379',
  CORS_ORIGINS: 'http://localhost:3000',
  MEILISEARCH_HOST: 'http://localhost:7700',
  MEILISEARCH_API_KEY: 'masterKey',
  INTERNAL_API_SECRET: 'changeme-internal-secret',
  JWT_ACCESS_SECRET: 'changeme-jwt-access-secret',
  MINIO_ENDPOINT: 'localhost',
  MINIO_PORT: '9000',
  MINIO_USE_SSL: 'false',
  MINIO_CATALOG_BUCKET: 'catalog',
  E4_API_URL: '',
};

const promotionDefaults = {
  PROMOTIONS_FREE_SHIPPING_THRESHOLD: 5000000,
  PROMOTIONS_SHIPPING_AMOUNT: 150000,
  PROMOTIONS_CACHE_TTL_PRODUCT: 60,
  PROMOTIONS_CACHE_TTL_CAMPAIGN: 30,
  PROMOTIONS_CACHE_TTL_FLASH: 10,
};

const promotionKeys = Object.keys(promotionDefaults) as Array<keyof typeof promotionDefaults>;

describe('configuration', () => {
  it('CA-TASK-28#5 .env.example documents the five promotions variables with defaults', () => {
    const example = readFileSync(resolve(process.cwd(), '../../.env.example'), 'utf8');
    for (const [key, value] of Object.entries(promotionDefaults)) {
      expect(example).toContain(`${key}=${value}`);
    }
  });

  it('CA-TASK-28#6 env.ts validates promotions vars with documented defaults and rejects negatives', () => {
    expect(validateEnvironment(valid)).toMatchObject(promotionDefaults);
    expect(validateEnvironment({ ...valid, PROMOTIONS_FREE_SHIPPING_THRESHOLD: '0' }).PROMOTIONS_FREE_SHIPPING_THRESHOLD).toBe(0);
    expect(
      validateEnvironment({
        ...valid,
        PROMOTIONS_FREE_SHIPPING_THRESHOLD: '100',
        PROMOTIONS_SHIPPING_AMOUNT: '200',
        PROMOTIONS_CACHE_TTL_PRODUCT: '15',
        PROMOTIONS_CACHE_TTL_CAMPAIGN: '20',
        PROMOTIONS_CACHE_TTL_FLASH: '5',
      }),
    ).toMatchObject({
      PROMOTIONS_FREE_SHIPPING_THRESHOLD: 100,
      PROMOTIONS_SHIPPING_AMOUNT: 200,
      PROMOTIONS_CACHE_TTL_PRODUCT: 15,
      PROMOTIONS_CACHE_TTL_CAMPAIGN: 20,
      PROMOTIONS_CACHE_TTL_FLASH: 5,
    });
    for (const key of promotionKeys) {
      expect(() => validateEnvironment({ ...valid, [key]: '-1' })).toThrow(key);
    }
  });

  it('CA-9.3 identifies a missing DATABASE_URL', () => {
    expect(() => validateEnvironment({ ...valid, DATABASE_URL: undefined })).toThrow('DATABASE_URL');
  });

  it('uses the specified throttle defaults', () => {
    expect(validateEnvironment(valid)).toMatchObject({ API_PORT: 4000, THROTTLE_TTL: 60, THROTTLE_LIMIT: 100 });
  });

  it('CA-TASK-4 requires MEILISEARCH_HOST, MEILISEARCH_API_KEY and INTERNAL_API_SECRET', () => {
    expect(() => validateEnvironment({ ...valid, MEILISEARCH_HOST: undefined })).toThrow('MEILISEARCH_HOST');
    expect(() => validateEnvironment({ ...valid, MEILISEARCH_API_KEY: undefined })).toThrow('MEILISEARCH_API_KEY');
    expect(() => validateEnvironment({ ...valid, INTERNAL_API_SECRET: undefined })).toThrow('INTERNAL_API_SECRET');
  });

  it('requires JWT_ACCESS_SECRET for admin cookie auth', () => {
    expect(() => validateEnvironment({ ...valid, JWT_ACCESS_SECRET: undefined })).toThrow('JWT_ACCESS_SECRET');
  });

  it('applies catalog home and MinIO defaults when optional vars are omitted', () => {
    expect(validateEnvironment(valid)).toMatchObject({
      E4_API_URL: '',
      HOME_FEATURED_MAX: 12,
      HOME_BEST_SELLERS_MAX: 8,
      MINIO_ENDPOINT: 'localhost',
      MINIO_PORT: 9000,
      MINIO_USE_SSL: false,
      MINIO_ACCESS_KEY: 'minioadmin',
      MINIO_SECRET_KEY: 'minioadmin',
      MINIO_CATALOG_BUCKET: 'catalog',
    });
  });
});
