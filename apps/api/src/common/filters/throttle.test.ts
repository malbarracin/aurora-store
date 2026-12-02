import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { Controller, Get, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter';

const LIMIT = 100;
const REQUESTS = 110;

// Decorators are applied as plain calls: the test runner does not transform decorator syntax.
class PingController {
  ping() {
    return { ok: true };
  }
}
Get()(PingController.prototype, 'ping', Object.getOwnPropertyDescriptor(PingController.prototype, 'ping')!);
Controller('ping')(PingController);

// Same wiring as AppModule (global guard + global filter), without database or Redis.
class ThrottledModule {}
Module({
  imports: [ThrottlerModule.forRoot({ errorMessage: 'Too Many Requests', throttlers: [{ ttl: 60_000, limit: LIMIT }] })],
  controllers: [PingController],
  providers: [ { provide: APP_FILTER, useClass: AllExceptionsFilter }, { provide: APP_GUARD, useClass: ThrottlerGuard } ],
})(ThrottledModule);

describe('rate limit over HTTP', () => {
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    app = await NestFactory.create(ThrottledModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/ping`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('CA-3.4 answers 429 with the standard error shape after the limit', async () => {
    const responses: Response[] = [];
    for (let index = 0; index < REQUESTS; index += 1) {
      responses.push(await fetch(url, { headers: { 'x-correlation-id': 'ca-3-4' } }));
    }

    expect(responses.slice(0, LIMIT).every((response) => response.status === 200)).toBe(true);
    const rejected = responses.slice(LIMIT);
    expect(rejected.map((response) => response.status)).toEqual(Array(REQUESTS - LIMIT).fill(429));
    for (const response of rejected) {
      expect(response.headers.get('x-correlation-id')).toBe('ca-3-4');
      expect(response.headers.get('retry-after')).toBe('60');
      expect(await response.json()).toEqual({ code: 'TOO_MANY_REQUESTS', message: 'Too Many Requests', correlationId: 'ca-3-4' });
    }
  });
});
