import { Controller, Get, Inject, NotFoundException, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { ProductPricing } from '@aurora/contracts/promotions';
import { Roles } from '../../catalog/auth/roles.decorator';
import { JwtAuthGuard } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';
import { PricingPreviewQuerySchema } from '../dto/pricing-preview.dto';
import { domainError, parseRequest } from '../services/admin-support';
import { PricingService } from '../services/pricing.service';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Fecha ISO-8601 con zona; cualquier otra cosa es 400 `INVALID_DATE`. */
export function parsePreviewDate(value: string): Date {
  const date = new Date(value);
  if (!ISO_DATE.test(value) || Number.isNaN(date.getTime())) {
    throw domainError(400, 'INVALID_DATE', "El parámetro 'at' debe ser una fecha ISO-8601 válida");
  }
  return date;
}

@ApiTags('admin-promotions')
@ApiCookieAuth('access_token')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sin sesión' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: el rol no es admin ni marketing' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'marketing')
@Controller('admin/pricing')
export class AdminPreviewController {
  constructor(@Inject(PricingService) private readonly pricing: PricingService) {}

  @Get('preview')
  @ApiOperation({ summary: 'Precio que tendría un producto en una fecha, con los descuentos y campañas programados' })
  @ApiQuery({ name: 'product_id', example: '00000000-0000-4000-8000-000000000001' })
  @ApiQuery({ name: 'variant_id', required: false })
  @ApiQuery({ name: 'at', example: '2026-11-29T03:00:00Z', description: 'Fecha ISO-8601 con zona' })
  @ApiOkResponse({
    description: 'Mismo formato que un ítem de POST /pricing/products',
    schema: {
      example: {
        product_id: '00000000-0000-4000-8000-000000000001',
        variant_id: null,
        price_list: 1299900,
        price_final: 909930,
        price_before: 1299900,
        discount_pct: 30,
        ribbon: '30 % OFF',
        installments: [],
        flash: null,
        breakdown: [{ type: 'campaign_discount', label: 'Black Friday', discount_pct: 30, applied: true }],
      },
    },
  })
  @ApiBadRequestResponse({ description: 'INVALID_DATE: at no es una fecha ISO-8601. BAD_REQUEST: product_id o variant_id inválidos' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: el producto o la variante no existen o el producto no está publicado' })
  async preview(@Query() query: unknown): Promise<ProductPricing> {
    const { product_id, variant_id, at } = parseRequest(PricingPreviewQuerySchema, query);
    const result = await this.pricing.priceProducts([{ product_id, variant_id: variant_id ?? null }], { at: parsePreviewDate(at) });
    const pricing = result.items[0];
    if (!pricing || pricing.error) throw new NotFoundException('Producto no encontrado');
    return pricing;
  }
}
