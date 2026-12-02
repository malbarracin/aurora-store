import { Injectable, type ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { COUPON_THROTTLE } from '../promotions.constants';

/**
 * Límite propio para los pedidos que prueban un cupón (20 cada 60 s por IP): evita enumerar códigos.
 * Los pedidos sin `coupon_code` no cuentan acá; siguen bajo el límite general de la API.
 */
@Injectable()
export class CouponThrottleGuard extends ThrottlerGuard {
  override async onModuleInit(): Promise<void> {
    await super.onModuleInit();
    this.throttlers = [{ name: 'default', limit: COUPON_THROTTLE.limit, ttl: COUPON_THROTTLE.ttlMs }];
  }

  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    const body: unknown = context.switchToHttp().getRequest<{ body?: unknown }>().body;
    return !hasCouponCode(body);
  }

  /** Contador aparte del límite general, que usa la misma ruta y la misma IP. */
  protected override generateKey(context: ExecutionContext, suffix: string, name: string): string {
    return super.generateKey(context, suffix, `coupon-${name}`);
  }
}

function hasCouponCode(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || !('coupon_code' in body)) return false;
  return body.coupon_code !== undefined && body.coupon_code !== null && body.coupon_code !== '';
}
