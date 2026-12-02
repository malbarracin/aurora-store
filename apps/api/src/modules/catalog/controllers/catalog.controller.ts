import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ProductQueryDto } from '../dto/product-query.dto';
import { CatalogService } from '../services/catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {}

  @Get('categories')
  @ApiOperation({ summary: 'Listar categorías' })
  @ApiOkResponse({ description: 'Listado de categorías' })
  listCategories() {
    return this.catalog.listCategories();
  }

  @Get('categories/:slug/products')
  @ApiOperation({ summary: 'Productos publicados de una categoría' })
  @ApiParam({ name: 'slug', example: 'mujer' })
  @ApiOkResponse({ description: 'Listado paginado con facetas' })
  listCategoryProducts(@Param('slug') slug: string, @Query() query: ProductQueryDto) {
    return this.catalog.listProductsByCategorySlug(slug, query);
  }

  @Get('collections')
  @ApiOperation({ summary: 'Listar colecciones activas' })
  @ApiOkResponse({ description: 'Listado de colecciones activas' })
  listCollections() {
    return this.catalog.listCollections();
  }

  @Get('collections/:slug')
  @ApiOperation({ summary: 'Detalle de una colección' })
  @ApiParam({ name: 'slug', example: 'nueva-temporada' })
  @ApiOkResponse({ description: 'Colección' })
  getCollection(@Param('slug') slug: string) {
    return this.catalog.getCollectionBySlug(slug);
  }

  @Get('collections/:slug/products')
  @ApiOperation({ summary: 'Productos publicados de una colección' })
  @ApiParam({ name: 'slug', example: 'nueva-temporada' })
  @ApiOkResponse({ description: 'Listado paginado con facetas' })
  listCollectionProducts(@Param('slug') slug: string, @Query() query: ProductQueryDto) {
    return this.catalog.listProductsByCollectionSlug(slug, query);
  }

  @Get('products')
  @ApiOperation({ summary: 'Listado general de productos publicados' })
  @ApiOkResponse({ description: 'Listado paginado con facetas' })
  listProducts(@Query() query: ProductQueryDto) {
    return this.catalog.listProducts(query);
  }

  @Get('home')
  @ApiOperation({ summary: 'Home: destacados, colecciones activas y más vendidos' })
  @ApiOkResponse({ description: 'Secciones de la home' })
  getHome() {
    return this.catalog.getHome();
  }
}
