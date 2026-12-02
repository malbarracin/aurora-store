import { createHash } from 'node:crypto';
import { Injectable, type ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { COUPON_THROTTLE } from '../promotions.constants';

/** Campos del cuerpo en los que llega un código de cupón: `coupon_code` en el carrito, `code` al validarlo. */
const COUPON_FIELDS = ['coupon_code', 'code'] as const;

/**
 * Límite propio para los pedidos que prueban un cupón (20 cada 60 s por IP): evita enumerar códigos.
 * Los pedidos sin código de cupón no cuentan acá; siguen bajo el límite general de la API.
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

  /**
   * Un solo contador por IP para todas las rutas que prueban cupones (no entra la ruta en la clave),
   * aparte del límite general: repartir los intentos entre el carrito y la validación no da más intentos.
   */
  protected override generateKey(_context: ExecutionContext, suffix: string, name: string): string {
    return createHash('sha256').update(`coupon-${name}-${suffix}`).digest('hex');
  }
}

function hasCouponCode(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const fields: Record<string, unknown> = { ...body };
  return COUPON_FIELDS.some((field) => fields[field] !== undefined && fields[field] !== null && fields[field] !== '');
}
