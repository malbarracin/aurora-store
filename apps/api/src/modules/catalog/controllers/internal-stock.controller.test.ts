import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BadRequestException,
  ParseUUIDPipe,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { ReserveStockDto } from '../dto/reserve-stock.dto';
import { INTERNAL_TOKEN_HEADER, InternalTokenGuard } from '../guards/internal-token.guard';
import { InternalStockController } from './internal-stock.controller';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

function createGuard(secret: string): InternalTokenGuard {
  const config = { get: () => secret } as unknown as ConfigService;
  return new InternalTokenGuard(config);
}

function createContext(token: string | undefined) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: token === undefined ? {} : { [INTERNAL_TOKEN_HEADER]: token },
      }),
    }),
  };
}

describe('InternalStockController', () => {
  it('CA-TASK-9 #5 POST reserve without X-Internal-Token or invalid token → 401', () => {
    const guard = createGuard('changeme-internal-secret');
    expect(() => guard.canActivate(createContext(undefined) as never)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(createContext('wrong') as never)).toThrow(UnauthorizedException);
  });

  it('InternalTokenGuard accepts a valid X-Internal-Token', () => {
    const secret = 'changeme-internal-secret';
    const guard = createGuard(secret);
    expect(guard.canActivate(createContext(secret) as never)).toBe(true);
  });

  it('CA-TASK-9 #7 InternalStockController is excluded from public OpenAPI', () => {
    const source = readFileSync(resolve(__dirname, 'internal-stock.controller.ts'), 'utf8');
    const openapi = readFileSync(resolve(__dirname, '../../../../openapi.json'), 'utf8');
    expect(source).toContain('@ApiExcludeController()');
    expect(source).toContain('InternalTokenGuard');
    expect(source).toContain("Controller('internal/stock')");
    expect(source).toContain('ParseUUIDPipe');
    expect(openapi).not.toContain('/internal/stock');
  });

  it('ParseUUIDPipe on reservationId rejects non-UUID with 400', async () => {
    const uuidPipe = new ParseUUIDPipe();
    await expect(
      uuidPipe.transform('not-a-uuid', { type: 'param', data: 'reservationId' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      uuidPipe.transform('11111111-1111-1111-1111-111111111111', {
        type: 'param',
        data: 'reservationId',
      } as never),
    ).resolves.toBe('11111111-1111-1111-1111-111111111111');
  });

  it('CA-TASK-9 validates ReserveStockDto and delegates to StockService', async () => {
    await expect(
      pipe.transform({ variant_id: 'not-uuid', quantity: 0, order_id: '' }, {
        type: 'body',
        metatype: ReserveStockDto,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const reservationId = '22222222-2222-2222-2222-222222222222';
    const stock = {
      reserve: vi.fn().mockResolvedValue({
        reservation_id: reservationId,
        expires_at: '2026-01-01T12:15:00.000Z',
      }),
      confirm: vi.fn().mockResolvedValue({ ok: true }),
      release: vi.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new InternalStockController(stock as never);

    const body: ReserveStockDto = {
      variant_id: '11111111-1111-1111-1111-111111111111',
      quantity: 1,
      order_id: 'ord-1',
    };
    await controller.reserve(body);
    await controller.confirm(reservationId);
    await controller.release(reservationId);

    expect(stock.reserve).toHaveBeenCalledWith(body);
    expect(stock.confirm).toHaveBeenCalledWith(reservationId);
    expect(stock.release).toHaveBeenCalledWith(reservationId);
  });
});
