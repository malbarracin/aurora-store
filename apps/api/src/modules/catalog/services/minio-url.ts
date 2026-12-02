import type { Environment } from '../../../config/env';

/** Construye la URL pública de un objeto en el bucket de catálogo. */
export function catalogObjectUrl(
  env: Pick<Environment, 'MINIO_ENDPOINT' | 'MINIO_PORT' | 'MINIO_USE_SSL' | 'MINIO_CATALOG_BUCKET'>,
  minioKey: string,
): string {
  const protocol = env.MINIO_USE_SSL ? 'https' : 'http';
  const key = minioKey.replace(/^\/+/, '');
  return `${protocol}://${env.MINIO_ENDPOINT}:${env.MINIO_PORT}/${env.MINIO_CATALOG_BUCKET}/${key}`;
}
