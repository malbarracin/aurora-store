import { BadRequestException, Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBody, ApiOkResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import type { CartPricing, ProductPricing } from '@aurora/contracts/promotions';
import type { ZodType } from 'zod';
import { PricingCartRequestSchema } from '../dto/pricing-cart.dto';
import { PricingProductsRequestSchema } from '../dto/pricing-products.dto';
import { CouponThrottleGuard } from '../guards/coupon-throttle.guard';
import { CartPricingService, EMPTY_CART_ERROR } from '../services/cart-pricing.service';
import { PricingService } from '../services/pricing.service';

const EXAMPLE_PRODUCT_ID = '00000000-0000-4000-8000-000000000001';

function parseBody<T>(schema: ZodType<T>, body: unknown, message: string): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      message,
      details: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
  return result.data;
}

function hasNoItems(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'items' in body && Array.isArray(body.items) && body.items.length === 0;
}

/** Rutas públicas del motor de precios: no requieren sesión. */
@ApiTags('pricing')
@Controller('pricing')
export class PricingController {
  constructor(
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(CartPricingService) private readonly cart: CartPricingService,
  ) {}

  @Post('products')
  @HttpCode(200)
  @ApiOperation({ summary: 'Precio final de uno o varios productos o variantes (hasta 50)' })
  @ApiBody({ schema: { example: { items: [{ product_id: EXAMPLE_PRODUCT_ID, variant_id: null }] } } })
  @ApiOkResponse({ description: 'Un precio por ítem pedido, en el mismo orden; los inexistentes llevan error NOT_FOUND' })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: items vacío, más de 50 o datos inválidos' })
  products(@Body() body: unknown): Promise<{ items: ProductPricing[] }> {
    const request = parseBody(PricingProductsRequestSchema, body, 'Datos de precios inválidos');
    return this.pricing.priceProducts(request.items);
  }

  @Post('cart')
  @HttpCode(200)
  @UseGuards(CouponThrottleGuard)
  @ApiOperation({ summary: 'Precio completo de un carrito: descuentos, promociones, cupón, envío y cuotas' })
  @ApiBody({
    schema: {
      example: {
        items: [{ product_id: EXAMPLE_PRODUCT_ID, quantity: 3 }],
        coupon_code: 'BFRIDAY30',
        postal_code: '1001',
      },
    },
  })
  @ApiOkResponse({ description: 'Líneas, subtotal, cupón, envío, total y cuotas' })
  @ApiBadRequestResponse({ description: 'EMPTY_CART: items vacío. BAD_REQUEST: datos inválidos, más de 100 ítems o producto inexistente' })
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_REQUESTS: más de 20 pedidos con coupon_code en 60 s desde la misma IP' })
  cartPrice(@Body() body: unknown): Promise<CartPricing> {
    if (hasNoItems(body)) throw new BadRequestException(EMPTY_CART_ERROR);
    const request = parseBody(PricingCartRequestSchema, body, 'Datos del carrito inválidos');
    return this.cart.priceCart(request);
  }
}
