import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBody, ApiOkResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import type { CouponValidation } from '@aurora/contracts/promotions';
import { parseRequest } from '../dto/parse-request';
import { CouponValidateRequestSchema } from '../dto/validate-coupon.dto';
import { CouponThrottleGuard } from '../guards/coupon-throttle.guard';
import { CouponService } from '../services/coupon.service';

/** Ruta pública: no requiere sesión y tiene su propio límite de pedidos para que no se puedan adivinar códigos. */
@ApiTags('coupons')
@Controller('coupons')
export class CouponsController {
  constructor(@Inject(CouponService) private readonly coupons: CouponService) {}

  @Post('validate')
  @HttpCode(200)
  @UseGuards(CouponThrottleGuard)
  @ApiOperation({ summary: 'Dice si un cupón aplica a un subtotal o a un carrito y, si no, por qué' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['code', 'subtotal'],
      properties: {
        code: { type: 'string', maxLength: 64, example: 'BFRIDAY30' },
        subtotal: { type: 'integer', minimum: 0, description: 'Centavos, ya con descuentos y promociones', example: 700000 },
        customer_id: { type: 'string', format: 'uuid', description: 'Para comprobar usos por cliente y primera compra' },
        items: {
          type: 'array',
          description: 'Ítems del carrito: con ellos se comprueba si el cupón es combinable y si alguno es de sus categorías',
          items: {
            type: 'object',
            required: ['product_id', 'quantity'],
            properties: {
              product_id: { type: 'string', format: 'uuid' },
              variant_id: { type: 'string', format: 'uuid', nullable: true },
              quantity: { type: 'integer', minimum: 1, maximum: 999 },
            },
          },
        },
      },
    },
  })
  @ApiOkResponse({
    description:
      'valid: true con discount_type, discount_value y discount_amount; o valid: false con reason (NOT_FOUND, MAX_USES_REACHED, CUSTOMER_MAX_USES_REACHED, FIRST_PURCHASE_ONLY, BELOW_MINIMUM con missing_amount, NOT_COMBINABLE, NO_ELIGIBLE_ITEMS). Un cupón vencido responde NOT_FOUND.',
  })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos o producto inexistente en items' })
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_REQUESTS: más de 20 pedidos con cupón en 60 s desde la misma IP (Retry-After)' })
  validate(@Body() body: unknown): Promise<CouponValidation> {
    return this.coupons.validate(parseRequest(CouponValidateRequestSchema, body, 'Datos del cupón inválidos'));
  }
}
