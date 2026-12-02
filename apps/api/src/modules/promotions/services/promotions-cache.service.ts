import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { Environment } from '../../../config/env';

@Injectable()
export class PromotionsCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(PromotionsCacheService.name);
  private readonly redis: Redis;
  private readonly ttl: number;

  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    this.ttl = config.get('PROMOTIONS_CACHE_TTL_PRODUCT', { infer: true });
    this.redis = new Redis(config.get('REDIS_URL', { infer: true }), {
      lazyConnect: true,
      connectTimeout: 1000,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
    });
    this.redis.on('error', () => this.logger.warn('Redis de promociones no disponible'));
  }

  async get(key: string): Promise<string | null> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      return await this.redis.get(key);
    } catch {
      this.logger.warn('No se pudo leer la caché de promociones');
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds: number = this.ttl): Promise<void> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      await this.redis.set(key, value, 'EX', ttlSeconds);
    } catch {
      this.logger.warn('No se pudo guardar en la caché de promociones');
    }
  }

  async del(key: string): Promise<void> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      await this.redis.del(key);
    } catch {
      this.logger.warn('No se pudo invalidar la caché de promociones');
    }
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }
}
