import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { CreateVariantDto } from '../dto/create-variant.dto';
import { StockAdjustmentDto } from '../dto/stock-adjustment.dto';
import { UpdateVariantDto } from '../dto/update-variant.dto';
import { JwtAuthGuard, type AuthUser } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { AdminCatalogService } from '../services/admin-catalog.service';

@ApiTags('admin-catalog')
@ApiCookieAuth('access_token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('admin')
export class AdminVariantsController {
  constructor(@Inject(AdminCatalogService) private readonly admin: AdminCatalogService) {}

  @Post('products/:id/variants')
  @ApiOperation({ summary: 'Crear variante de producto' })
  @ApiCreatedResponse({ description: 'Variante creada' })
  createVariant(@Param('id', ParseUUIDPipe) id: string, @Body() body: CreateVariantDto) {
    return this.admin.createVariant(id, body);
  }

  @Patch('variants/:id')
  @ApiOperation({ summary: 'Editar variante' })
  @ApiOkResponse({ description: 'Variante actualizada' })
  updateVariant(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateVariantDto) {
    return this.admin.updateVariant(id, body);
  }

  @Delete('variants/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar variante' })
  @ApiNoContentResponse({ description: 'Variante eliminada' })
  async deleteVariant(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.admin.deleteVariant(id);
  }

  @Post('variants/:id/stock-adjustments')
  @ApiOperation({ summary: 'Ajustar stock de una variante con motivo' })
  @ApiCreatedResponse({ description: 'Ajuste registrado y stock actualizado' })
  adjustStock(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StockAdjustmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.adjustStock(id, body, user.sub);
  }
}
