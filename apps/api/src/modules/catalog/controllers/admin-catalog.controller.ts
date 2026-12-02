import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiCookieAuth,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import { AdminProductQueryDto } from '../dto/admin-product-query.dto';
import { AssociateCollectionProductDto } from '../dto/associate-collection-product.dto';
import { CreateCategoryDto } from '../dto/create-category.dto';
import { CreateCollectionDto } from '../dto/create-collection.dto';
import { CreateProductDto } from '../dto/create-product.dto';
import { PhotosOrderDto } from '../dto/photos-order.dto';
import { UpdateCategoryDto } from '../dto/update-category.dto';
import { UpdateCollectionDto } from '../dto/update-collection.dto';
import { UpdateProductDto } from '../dto/update-product.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { AdminCatalogService } from '../services/admin-catalog.service';

@ApiTags('admin-catalog')
@ApiCookieAuth('access_token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('admin')
export class AdminCatalogController {
  constructor(@Inject(AdminCatalogService) private readonly admin: AdminCatalogService) {}

  @Get('products')
  @ApiOperation({ summary: 'Listar productos (todos los estados)' })
  @ApiOkResponse({ description: 'Listado paginado de productos' })
  listProducts(@Query() query: AdminProductQueryDto) {
    return this.admin.listProducts(query);
  }

  @Post('products')
  @ApiOperation({ summary: 'Crear producto en borrador' })
  @ApiCreatedResponse({ description: 'Producto creado (status=draft)' })
  createProduct(@Body() body: CreateProductDto) {
    return this.admin.createProduct(body);
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Detalle de producto (incluye draft/archived)' })
  @ApiOkResponse({ description: 'Producto completo' })
  getProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.getProduct(id);
  }

  @Patch('products/:id')
  @ApiOperation({ summary: 'Editar producto' })
  @ApiOkResponse({ description: 'Producto actualizado' })
  updateProduct(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateProductDto) {
    return this.admin.updateProduct(id, body);
  }

  @Patch('products/:id/publish')
  @ApiOperation({ summary: 'Publicar producto' })
  @ApiOkResponse({ description: 'Producto publicado' })
  publishProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.publishProduct(id);
  }

  @Patch('products/:id/archive')
  @ApiOperation({ summary: 'Archivar producto' })
  @ApiOkResponse({ description: 'Producto archivado' })
  archiveProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.archiveProduct(id);
  }

  @Post('products/:id/photos')
  @ApiOperation({ summary: 'Subir foto de producto a MinIO' })
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ description: 'Foto creada' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  uploadPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('alt') alt?: string,
  ) {
    return this.admin.uploadPhoto(id, file, alt);
  }

  @Patch('products/:id/photos/order')
  @ApiOperation({ summary: 'Reordenar fotos del producto' })
  @ApiOkResponse({ description: 'Fotos en el nuevo orden' })
  reorderPhotos(@Param('id', ParseUUIDPipe) id: string, @Body() body: PhotosOrderDto) {
    return this.admin.reorderPhotos(id, body);
  }

  @Delete('products/:id/photos/:photoId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar foto de producto' })
  @ApiNoContentResponse({ description: 'Foto eliminada' })
  async deletePhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ): Promise<void> {
    await this.admin.deletePhoto(id, photoId);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Crear categoría' })
  @ApiCreatedResponse({ description: 'Categoría creada' })
  createCategory(@Body() body: CreateCategoryDto) {
    return this.admin.createCategory(body);
  }

  @Patch('categories/:id')
  @ApiOperation({ summary: 'Editar categoría' })
  @ApiOkResponse({ description: 'Categoría actualizada' })
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateCategoryDto) {
    return this.admin.updateCategory(id, body);
  }

  @Post('collections')
  @ApiOperation({ summary: 'Crear colección' })
  @ApiCreatedResponse({ description: 'Colección creada' })
  createCollection(@Body() body: CreateCollectionDto) {
    return this.admin.createCollection(body);
  }

  @Patch('collections/:id')
  @ApiOperation({ summary: 'Editar colección' })
  @ApiOkResponse({ description: 'Colección actualizada' })
  updateCollection(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateCollectionDto) {
    return this.admin.updateCollection(id, body);
  }

  @Post('collections/:id/products')
  @ApiOperation({ summary: 'Asociar producto a colección' })
  @ApiOkResponse({ description: 'Colección con producto asociado' })
  associateProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssociateCollectionProductDto,
  ) {
    return this.admin.associateProduct(id, body.productId);
  }

  @Delete('collections/:id/products/:productId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Desasociar producto de colección' })
  @ApiNoContentResponse({ description: 'Asociación eliminada' })
  async dissociateProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productId', ParseUUIDPipe) productId: string,
  ): Promise<void> {
    await this.admin.dissociateProduct(id, productId);
  }
}
