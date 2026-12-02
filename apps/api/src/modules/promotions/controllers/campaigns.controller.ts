import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { CampaignDetail, CampaignList, OffersResponse } from '@aurora/contracts/promotions';
import { OffersQuerySchema } from '../dto/offers-query.dto';
import { parseRequest } from '../dto/parse-request';
import { CampaignService } from '../services/campaign.service';

/** Rutas públicas de campañas y ofertas: no requieren sesión. */
@ApiTags('campaigns')
@Controller()
export class CampaignsController {
  constructor(@Inject(CampaignService) private readonly campaigns: CampaignService) {}

  @Get('campaigns/active')
  @ApiOperation({ summary: 'Campañas que están corriendo ahora' })
  @ApiOkResponse({ description: '{ items: Campaign[] } con fechas, banner, tema y status active' })
  active(): Promise<CampaignList> {
    return this.campaigns.active();
  }

  @Get('campaigns/upcoming')
  @ApiOperation({ summary: 'Campañas que empiezan en los próximos 7 días' })
  @ApiOkResponse({ description: '{ items: Campaign[] } con status upcoming, de la más cercana a la más lejana' })
  upcoming(): Promise<CampaignList> {
    return this.campaigns.upcoming();
  }

  @Get('campaigns/:slug')
  @ApiOperation({ summary: 'Detalle de una campaña: fechas, banner, tema, estado y productos con su precio' })
  @ApiParam({ name: 'slug', example: 'black-friday' })
  @ApiOkResponse({ description: 'Campaign más non_combinable, products (hasta 100, del mayor descuento al menor) y products_total' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: no hay una campaña con ese slug' })
  bySlug(@Param('slug') slug: string): Promise<CampaignDetail> {
    return this.campaigns.bySlug(slug);
  }

  @Get('offers')
  @ApiOperation({ summary: 'Productos con descuento vigente, del mayor porcentaje al menor' })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, default: 1 } })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } })
  @ApiQuery({ name: 'category', required: false, description: 'Slug de la categoría', schema: { type: 'string' } })
  @ApiOkResponse({ description: '{ items, total, page, limit }; cada ítem trae precio de lista, precio final, discount_pct, ribbon y flash' })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: page, limit o category inválidos' })
  offers(@Query() query: unknown): Promise<OffersResponse> {
    return this.campaigns.offers(parseRequest(OffersQuerySchema, query, 'Parámetros de ofertas inválidos'));
  }
}
