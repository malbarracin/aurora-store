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

describe('configuration', () => {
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
