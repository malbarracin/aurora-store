import { BadRequestException, Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PricingProductsRequestSchema } from '../dto/pricing-products.dto';
import { PricingCartRequestSchema } from '../dto/pricing-cart.dto';
import { PricingService } from '../services/pricing.service';
import { CartPricingService } from '../services/cart-pricing.service';

@ApiTags('pricing')
@Controller('pricing')
export class PricingController {
  constructor(@Inject(PricingService) private readonly pricing: PricingService, @Inject(CartPricingService) private readonly cart: CartPricingService) {}

  @Post('products')
  @HttpCode(200)
  @ApiOperation({ summary: 'Calcular precios de productos' })
  @ApiBody({ schema: { example: { items: [{ product_id: '00000000-0000-4000-8000-000000000001' }] } } })
  @ApiOkResponse({ description: 'Precios calculados' })
  products(@Body() body: unknown) {
    const result = PricingProductsRequestSchema.safeParse(body);
    if (!result.success) throw new BadRequestException('Datos de precios inválidos');
    return this.pricing.priceProducts(result.data.items);
  }

  @Post('cart')
  @HttpCode(200)
  @ApiOperation({ summary: 'Calcular precio del carrito' })
  @ApiBody({ schema: { example: { items: [{ product_id: '00000000-0000-4000-8000-000000000001', quantity: 1 }] } } })
  @ApiOkResponse({ description: 'Precio del carrito calculado' })
  cartPrice(@Body() body: unknown) {
    if (typeof body === 'object' && body !== null && 'items' in body && Array.isArray(body.items) && body.items.length === 0) throw new BadRequestException({ code: 'EMPTY_CART', message: 'El carrito está vacío' });
    const result = PricingCartRequestSchema.safeParse(body);
    if (!result.success) throw new BadRequestException('Datos del carrito inválidos');
    return this.cart.priceCart(result.data);
  }
}
