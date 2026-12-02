import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NestMiddleware, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import Redis from 'ioredis';
import type { Environment } from '../../../config/env';

const GUEST_TTL_SECONDS = 90 * 24 * 60 * 60;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class GuestMiddleware implements NestMiddleware, OnModuleDestroy {
  private readonly redis: Redis;
  private readonly domain: string | undefined;

  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    this.redis = new Redis(config.get('REDIS_URL', { infer: true }));
    this.domain = config.get('COOKIE_DOMAIN', { infer: true }) || undefined;
  }

  async use(request: Request, response: Response, next: NextFunction): Promise<void> {
    try {
      const cookies = request.cookies as Record<string, string> | undefined;
      const guestId = cookies?.guestId;
      if (guestId && UUID_V4.test(guestId) && await this.redis.exists(`guest:${guestId}`)) {
        next();
        return;
      }
      const id = randomUUID();
      await this.redis.set(`guest:${id}`, '1', 'EX', GUEST_TTL_SECONDS);
      request.cookies = { ...cookies, guestId: id };
      response.cookie('guestId', id, {
        httpOnly: true, secure: true, sameSite: 'lax', path: '/',
        maxAge: GUEST_TTL_SECONDS * 1000, domain: this.domain,
      });
      next();
    } catch (error) {
      next(error);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }
}
