import { Controller, Get, HttpStatus, Inject, Module, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import Redis from 'ioredis';
import { Client } from 'pg';
import type { Environment } from '../config/env';

@ApiTags('health')
@Controller('health')
class HealthController {
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  @Get()
  @ApiResponse({ status: 200, description: 'Dependencies are healthy' })
  @ApiResponse({ status: 503, description: 'A dependency is unavailable' })
  async check(@Res({ passthrough: true }) response: Response) {
    const db = new Client({ connectionString: this.config.get('DATABASE_URL', { infer: true }), connectionTimeoutMillis: 2000 });
    const redis = new Redis(this.config.get('REDIS_URL', { infer: true }), { lazyConnect: true, connectTimeout: 2000, retryStrategy: () => null });
    redis.on('error', () => undefined);
    const [database, cache] = await Promise.allSettled([
      (async () => { try { await db.connect(); await db.query('SELECT 1'); } finally { await db.end(); } })(),
      (async () => { try { await redis.connect(); await redis.ping(); } finally { redis.disconnect(); } })(),
    ]);
    const healthy = database.status === 'fulfilled' && cache.status === 'fulfilled';
    response.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: healthy ? 'ok' : 'error', db: database.status === 'fulfilled' ? 'ok' : 'error', redis: cache.status === 'fulfilled' ? 'ok' : 'error' };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
