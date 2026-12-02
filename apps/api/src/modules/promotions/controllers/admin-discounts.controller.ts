import { Body, Controller, Delete, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Discount } from '@aurora/contracts/promotions';
import { CurrentUser } from '../../catalog/auth/current-user.decorator';
import { Roles } from '../../catalog/auth/roles.decorator';
import { JwtAuthGuard, type AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';
import { CreateDiscountRequestSchema } from '../dto/create-discount.dto';
import { UpdateDiscountRequestSchema } from '../dto/update-discount.dto';
import { parseRequest } from '../services/admin-support';
import { DiscountService } from '../services/discount.service';

const DISCOUNT_EXAMPLE = {
  type: 'percentage',
  value: 3000,
  scope: 'category',
  scope_id: '00000000-0000-4000-8000-000000000010',
  starts_at: '2026-11-29T03:00:00Z',
  ends_at: '2026-11-30T03:00:00Z',
  campaign_id: null,
  non_combinable: false,
};

@ApiTags('admin-promotions')
@ApiCookieAuth('access_token')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sin sesión' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: el rol no es admin ni marketing' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'marketing')
@Controller('admin/discounts')
export class AdminDiscountsController {
  constructor(@Inject(DiscountService) private readonly discounts: DiscountService) {}

  @Post()
  @ApiOperation({ summary: 'Crear un descuento (directo o promoción por cantidad)' })
  @ApiBody({ schema: { example: DISCOUNT_EXAMPLE } })
  @ApiCreatedResponse({ description: 'Descuento creado', schema: { example: { id: '00000000-0000-4000-8000-000000000020', ...DISCOUNT_EXAMPLE } } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiUnprocessableEntityResponse({ description: 'SCOPE_NOT_FOUND: scope_id no existe. CAMPAIGN_NOT_FOUND: campaign_id no existe' })
  create(@Body() body: unknown, @CurrentUser() user: AuthUser): Promise<Discount> {
    return this.discounts.create(parseRequest(CreateDiscountRequestSchema, body), user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Editar un descuento; invalida la caché de precios de los productos afectados' })
  @ApiBody({ schema: { example: { value: 4000 } } })
  @ApiOkResponse({ description: 'Descuento actualizado', schema: { example: { id: '00000000-0000-4000-8000-000000000020', ...DISCOUNT_EXAMPLE, value: 4000 } } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: el descuento no existe' })
  @ApiUnprocessableEntityResponse({ description: 'SCOPE_NOT_FOUND o CAMPAIGN_NOT_FOUND' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() user: AuthUser): Promise<Discount> {
    return this.discounts.update(id, parseRequest(UpdateDiscountRequestSchema, body), user);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar un descuento' })
  @ApiNoContentResponse({ description: 'Descuento eliminado' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: el descuento no existe' })
  @ApiUnprocessableEntityResponse({ description: 'CAMPAIGN_ACTIVE: es de una campaña activa. DISCOUNT_IN_USE: tiene ofertas relámpago' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.discounts.remove(id, user);
  }
}
