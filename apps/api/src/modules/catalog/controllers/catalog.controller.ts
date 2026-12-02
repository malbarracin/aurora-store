import type { ProductDetail } from '@aurora/contracts/catalog';
import { Controller, Get, Inject, Param } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CatalogService } from '../services/catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {}

  @Get('products/:slug')
  @ApiOperation({ summary: 'Ficha de producto publicado por slug' })
  @ApiParam({ name: 'slug', example: 'zapatilla-running-negra' })
  @ApiOkResponse({ description: 'ProductDetail con variantes, fotos, SEO y precios' })
  @ApiNotFoundResponse({ description: 'Producto no existe o está archivado' })
  getProductBySlug(@Param('slug') slug: string): Promise<ProductDetail> {
    return this.catalog.getProductBySlug(slug);
  }
}
