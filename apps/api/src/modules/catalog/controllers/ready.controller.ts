import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import Redis from 'ioredis';
import { Client } from 'pg';
import type { Environment } from '../../../config/env';
import { MeilisearchIndexService } from '../services/meilisearch-index.service';

type CheckStatus = 'ok' | 'error';

@ApiTags('health')
@Controller('health')
export class ReadyController {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(MeilisearchIndexService) private readonly meilisearch: MeilisearchIndexService,
  ) {}

  @Get('ready')
  @ApiResponse({ status: 200, description: 'PostgreSQL, Redis and Meilisearch are ready' })
  @ApiResponse({ status: 503, description: 'At least one dependency is unavailable' })
  async ready(@Res({ passthrough: true }) response: Response) {
    const checks = {
      db: await this.checkDatabase(),
      redis: await this.checkRedis(),
      meilisearch: await this.checkMeilisearch(),
    };

    const healthy = checks.db === 'ok' && checks.redis === 'ok' && checks.meilisearch === 'ok';
    response.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);

    return {
      status: healthy ? 'ok' : 'error',
      checks,
    };
  }

  private async checkDatabase(): Promise<CheckStatus> {
    const db = new Client({
      connectionString: this.config.get('DATABASE_URL', { infer: true }),
      connectionTimeoutMillis: 2000,
    });
    try {
      await db.connect();
      await db.query('SELECT 1');
      return 'ok';
    } catch {
      return 'error';
    } finally {
      await db.end().catch(() => undefined);
    }
  }

  private async checkRedis(): Promise<CheckStatus> {
    const redis = new Redis(this.config.get('REDIS_URL', { infer: true }), {
      lazyConnect: true,
      connectTimeout: 2000,
      retryStrategy: () => null,
    });
    redis.on('error', () => undefined);
    try {
      await redis.connect();
      await redis.ping();
      return 'ok';
    } catch {
      return 'error';
    } finally {
      redis.disconnect();
    }
  }

  private async checkMeilisearch(): Promise<CheckStatus> {
    try {
      return (await this.meilisearch.isHealthy()) ? 'ok' : 'error';
    } catch {
      return 'error';
    }
  }
}
