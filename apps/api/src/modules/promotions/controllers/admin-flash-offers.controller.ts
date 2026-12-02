import { Body, Controller, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AdminFlashOffer } from '@aurora/contracts/promotions';
import { CurrentUser } from '../../catalog/auth/current-user.decorator';
import { Roles } from '../../catalog/auth/roles.decorator';
import { JwtAuthGuard, type AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';
import { CreateFlashOfferRequestSchema } from '../dto/create-flash-offer.dto';
import { UpdateFlashOfferRequestSchema } from '../dto/update-flash-offer.dto';
import { parseRequest } from '../services/admin-support';
import { FlashOfferService } from '../services/flash-offer.service';

const FLASH_OFFER_EXAMPLE = {
  product_id: '00000000-0000-4000-8000-000000000001',
  variant_id: null,
  discount_id: '00000000-0000-4000-8000-000000000020',
  stock: 50,
  starts_at: '2026-11-29T03:00:00Z',
  ends_at: '2026-11-29T06:00:00Z',
};
const FLASH_OFFER_RESPONSE = {
  id: '00000000-0000-4000-8000-000000000050',
  ...FLASH_OFFER_EXAMPLE,
  campaign_id: null,
  stock_sold: 0,
  status: 'upcoming',
};

@ApiTags('admin-promotions')
@ApiCookieAuth('access_token')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sin sesión' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: el rol no es admin ni marketing' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'marketing')
@Controller('admin/flash-offers')
export class AdminFlashOffersController {
  constructor(@Inject(FlashOfferService) private readonly offers: FlashOfferService) {}

  @Post()
  @ApiOperation({ summary: 'Crear una oferta relámpago sobre un descuento existente' })
  @ApiBody({ schema: { example: FLASH_OFFER_EXAMPLE } })
  @ApiCreatedResponse({ description: 'Oferta relámpago creada', schema: { example: FLASH_OFFER_RESPONSE } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiUnprocessableEntityResponse({ description: 'PRODUCT_NOT_FOUND: producto o variante inexistente. DISCOUNT_INACTIVE: descuento inexistente o no vigente' })
  create(@Body() body: unknown, @CurrentUser() user: AuthUser): Promise<AdminFlashOffer> {
    return this.offers.create(parseRequest(CreateFlashOfferRequestSchema, body), user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Editar una oferta relámpago que todavía no empezó' })
  @ApiBody({ schema: { example: { stock: 80 } } })
  @ApiOkResponse({ description: 'Oferta relámpago actualizada', schema: { example: { ...FLASH_OFFER_RESPONSE, stock: 80 } } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: la oferta no existe' })
  @ApiUnprocessableEntityResponse({ description: 'CANNOT_EDIT_ACTIVE: la oferta ya empezó o terminó. DISCOUNT_INACTIVE' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() user: AuthUser): Promise<AdminFlashOffer> {
    return this.offers.update(id, parseRequest(UpdateFlashOfferRequestSchema, body), user);
  }
}
