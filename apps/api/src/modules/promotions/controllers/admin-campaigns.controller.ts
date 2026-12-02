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
import { AssociateDiscountRequestSchema } from '@aurora/contracts/promotions';
import type { AdminCampaign, CampaignDiscountLink } from '@aurora/contracts/promotions';
import { CurrentUser } from '../../catalog/auth/current-user.decorator';
import { Roles } from '../../catalog/auth/roles.decorator';
import { JwtAuthGuard, type AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';
import { CreateCampaignRequestSchema } from '../dto/create-campaign.dto';
import { UpdateCampaignRequestSchema } from '../dto/update-campaign.dto';
import { parseRequest } from '../services/admin-support';
import { CampaignAdminService } from '../services/campaign-admin.service';

const CAMPAIGN_EXAMPLE = {
  name: 'Black Friday',
  slug: 'black-friday',
  starts_at: '2026-11-29T03:00:00Z',
  ends_at: '2026-11-30T03:00:00Z',
  banner: { image_url: '/images/bf.jpg', text: 'Hasta 50 % OFF', href: '/campanas/black-friday' },
  theme: 'black_friday',
  non_combinable: false,
};
const CAMPAIGN_ID = '00000000-0000-4000-8000-000000000030';
const CAMPAIGN_RESPONSE = { id: CAMPAIGN_ID, ...CAMPAIGN_EXAMPLE, status: 'upcoming' };
const INVALID_CAMPAIGN = 'SLUG_DUPLICATE: slug repetido. INVALID_HREF: banner.href no es una ruta interna. INVALID_THEME: tema desconocido';

@ApiTags('admin-promotions')
@ApiCookieAuth('access_token')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sin sesión' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: el rol no alcanza' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'marketing')
@Controller('admin/campaigns')
export class AdminCampaignsController {
  constructor(@Inject(CampaignAdminService) private readonly campaigns: CampaignAdminService) {}

  @Post()
  @ApiOperation({ summary: 'Crear una campaña; se activa sola al llegar starts_at' })
  @ApiBody({ schema: { example: CAMPAIGN_EXAMPLE } })
  @ApiCreatedResponse({ description: 'Campaña creada', schema: { example: CAMPAIGN_RESPONSE } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiUnprocessableEntityResponse({ description: INVALID_CAMPAIGN })
  create(@Body() body: unknown, @CurrentUser() user: AuthUser): Promise<AdminCampaign> {
    return this.campaigns.create(parseRequest(CreateCampaignRequestSchema, body), user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Editar una campaña; invalida la caché de precios de sus productos' })
  @ApiBody({ schema: { example: { banner: { text: 'Hasta 60 % OFF' } } } })
  @ApiOkResponse({ description: 'Campaña actualizada', schema: { example: CAMPAIGN_RESPONSE } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: la campaña no existe' })
  @ApiUnprocessableEntityResponse({ description: INVALID_CAMPAIGN })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() user: AuthUser): Promise<AdminCampaign> {
    return this.campaigns.update(id, parseRequest(UpdateCampaignRequestSchema, body), user);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar una campaña que no está activa, con sus descuentos y ofertas relámpago; las terminadas, solo admin' })
  @ApiNoContentResponse({ description: 'Campaña eliminada' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: la campaña no existe' })
  @ApiUnprocessableEntityResponse({ description: 'CAMPAIGN_ACTIVE: la campaña está activa' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.campaigns.remove(id, user);
  }

  @Post(':id/discounts')
  @ApiOperation({ summary: 'Asociar un descuento existente a la campaña' })
  @ApiBody({ schema: { example: { discount_id: '00000000-0000-4000-8000-000000000020' } } })
  @ApiCreatedResponse({
    description: 'Descuento asociado',
    schema: { example: { campaign_id: CAMPAIGN_ID, discount_id: '00000000-0000-4000-8000-000000000020' } },
  })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: la campaña o el descuento no existen' })
  associateDiscount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
  ): Promise<CampaignDiscountLink> {
    const { discount_id } = parseRequest(AssociateDiscountRequestSchema, body);
    return this.campaigns.associateDiscount(id, discount_id, user);
  }
}
