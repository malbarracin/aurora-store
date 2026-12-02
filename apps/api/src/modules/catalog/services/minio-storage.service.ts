import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';
import type { Environment } from '../../../config/env';

@Injectable()
export class MinioStorageService {
  private client: Minio.Client | null = null;

  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  private getClient(): Minio.Client {
    if (!this.client) {
      this.client = new Minio.Client({
        endPoint: this.config.get('MINIO_ENDPOINT', { infer: true }),
        port: this.config.get('MINIO_PORT', { infer: true }),
        useSSL: this.config.get('MINIO_USE_SSL', { infer: true }),
        accessKey: this.config.get('MINIO_ACCESS_KEY', { infer: true }),
        secretKey: this.config.get('MINIO_SECRET_KEY', { infer: true }),
      });
    }
    return this.client;
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    const bucket = this.config.get('MINIO_CATALOG_BUCKET', { infer: true });
    try {
      const client = this.getClient();
      const exists = await client.bucketExists(bucket);
      if (!exists) {
        await client.makeBucket(bucket, '');
      }
      await client.putObject(bucket, key, body, body.length, { 'Content-Type': contentType });
    } catch (error) {
      throw new ServiceUnavailableException('El servicio de almacenamiento no está disponible', {
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  async removeObject(key: string): Promise<void> {
    const bucket = this.config.get('MINIO_CATALOG_BUCKET', { infer: true });
    try {
      await this.getClient().removeObject(bucket, key);
    } catch (error) {
      throw new ServiceUnavailableException('El servicio de almacenamiento no está disponible', {
        cause: error instanceof Error ? error : undefined,
      });
    }
  }
}
