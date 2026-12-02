import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { INTERNAL_TOKEN_HEADER, InternalTokenGuard } from '../../catalog/guards/internal-token.guard';
import { InternalFlashController } from './internal-flash.controller';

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

describe('InternalFlashController', () => {
  it('CA-TASK-32 #5 exige X-Internal-Token válido (timing-safe)', () => {
    const guard = createGuard('changeme-internal-secret');
    expect(() => guard.canActivate(createContext(undefined) as never)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(createContext('wrong') as never)).toThrow(UnauthorizedException);
    expect(guard.canActivate(createContext('changeme-internal-secret') as never)).toBe(true);
  });

  it('CA-TASK-32 #5 está excluido del OpenAPI y usa InternalTokenGuard', () => {
    const source = readFileSync(resolve(__dirname, 'internal-flash.controller.ts'), 'utf8');
    expect(source).toContain('@ApiExcludeController()');
    expect(source).toContain('InternalTokenGuard');
    expect(source).toContain("Controller('internal/promotions/flash-stock')");
    expect(source).toContain('decrement');

    const guardSource = readFileSync(
      resolve(__dirname, '../../catalog/guards/internal-token.guard.ts'),
      'utf8',
    );
    expect(guardSource).toContain('timingSafeEqual');

    const serviceSource = readFileSync(
      resolve(__dirname, '../services/flash-offer.service.ts'),
      'utf8',
    );
    expect(serviceSource).toContain('FOR UPDATE');
    expect(serviceSource).toContain('FLASH_OFFER_SOLD_OUT');
    expect(serviceSource).toContain('flash_offer.sold_out');
  });

  it('delega el decremento al FlashOfferService con el body validado', async () => {
    const flashOffers = {
      decrementStock: vi.fn().mockResolvedValue({ stock_remaining: 4 }),
    };
    const controller = new InternalFlashController(flashOffers as never);
    const body = {
      flash_offer_id: '00000000-0000-4000-8000-000000000050',
      quantity: 1,
      order_id: '00000000-0000-4000-8000-000000000099',
    };

    await expect(controller.decrement(body)).resolves.toEqual({ stock_remaining: 4 });
    expect(flashOffers.decrementStock).toHaveBeenCalledWith(body);
  });
});
