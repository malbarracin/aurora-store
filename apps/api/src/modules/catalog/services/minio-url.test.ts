import { describe, expect, it } from 'vitest';
import { catalogObjectUrl } from './minio-url';

describe('catalogObjectUrl', () => {
  it('CA-3.5 builds a MinIO host URL for a catalog object key', () => {
    const url = catalogObjectUrl(
      {
        MINIO_ENDPOINT: 'localhost',
        MINIO_PORT: 9000,
        MINIO_USE_SSL: false,
        MINIO_CATALOG_BUCKET: 'catalog',
      },
      'products/a1b2/foto1.jpg',
    );
    expect(url).toBe('http://localhost:9000/catalog/products/a1b2/foto1.jpg');
    expect(new URL(url).host).toContain('localhost');
    expect(new URL(url).port).toBe('9000');
  });
});
