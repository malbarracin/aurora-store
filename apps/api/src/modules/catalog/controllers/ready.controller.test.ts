import 'reflect-metadata';
import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { MeilisearchIndexService } from '../services/meilisearch-index.service';
import { ReadyController } from './ready.controller';

function createResponse() {
  return {
    statusCode: HttpStatus.OK,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
  };
}

describe('ReadyController', () => {
  it('CA-TASK-4 #7 returns 200 with ok checks when dependencies are available', async () => {
    const config = {
      get: (key: string) => {
        if (key === 'DATABASE_URL') return process.env.DATABASE_URL ?? 'postgresql://aurora:aurora@127.0.0.1:5432/aurora_dev';
        if (key === 'REDIS_URL') return process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
        return undefined;
      },
    } as unknown as ConfigService;

    const meilisearch = {
      isHealthy: vi.fn().mockResolvedValue(true),
    } as unknown as MeilisearchIndexService;

    const controller = new ReadyController(config, meilisearch);
    const response = createResponse();

    // Force dependency checks via private methods when infra is down: mock them.
    vi.spyOn(controller as never, 'checkDatabase' as never).mockResolvedValue('ok' as never);
    vi.spyOn(controller as never, 'checkRedis' as never).mockResolvedValue('ok' as never);

    const body = await controller.ready(response as never);

    expect(response.statusCode).toBe(HttpStatus.OK);
    expect(body).toEqual({
      status: 'ok',
      checks: { db: 'ok', redis: 'ok', meilisearch: 'ok' },
    });
  });

  it('CA-TASK-4 #7 returns 503 with failed check detail when Meilisearch is down', async () => {
    const config = { get: () => undefined } as unknown as ConfigService;
    const meilisearch = {
      isHealthy: vi.fn().mockResolvedValue(false),
    } as unknown as MeilisearchIndexService;

    const controller = new ReadyController(config, meilisearch);
    const response = createResponse();

    vi.spyOn(controller as never, 'checkDatabase' as never).mockResolvedValue('ok' as never);
    vi.spyOn(controller as never, 'checkRedis' as never).mockResolvedValue('ok' as never);

    const body = await controller.ready(response as never);

    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(body).toEqual({
      status: 'error',
      checks: { db: 'ok', redis: 'ok', meilisearch: 'error' },
    });
  });

  it('CA-TASK-4 #7 returns 503 with failed check detail when PostgreSQL is down', async () => {
    const config = { get: () => undefined } as unknown as ConfigService;
    const meilisearch = {
      isHealthy: vi.fn().mockResolvedValue(true),
    } as unknown as MeilisearchIndexService;

    const controller = new ReadyController(config, meilisearch);
    const response = createResponse();

    vi.spyOn(controller as never, 'checkDatabase' as never).mockResolvedValue('error' as never);
    vi.spyOn(controller as never, 'checkRedis' as never).mockResolvedValue('ok' as never);

    const body = await controller.ready(response as never);

    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(body).toEqual({
      status: 'error',
      checks: { db: 'error', redis: 'ok', meilisearch: 'ok' },
    });
  });

  it('CA-TASK-4 #7 returns 503 with failed check detail when Redis is down', async () => {
    const config = { get: () => undefined } as unknown as ConfigService;
    const meilisearch = {
      isHealthy: vi.fn().mockResolvedValue(true),
    } as unknown as MeilisearchIndexService;

    const controller = new ReadyController(config, meilisearch);
    const response = createResponse();

    vi.spyOn(controller as never, 'checkDatabase' as never).mockResolvedValue('ok' as never);
    vi.spyOn(controller as never, 'checkRedis' as never).mockResolvedValue('error' as never);

    const body = await controller.ready(response as never);

    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(body).toEqual({
      status: 'error',
      checks: { db: 'ok', redis: 'error', meilisearch: 'ok' },
    });
  });
});
