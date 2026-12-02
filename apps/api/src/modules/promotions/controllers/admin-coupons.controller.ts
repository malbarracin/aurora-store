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
import type { Coupon } from '@aurora/contracts/promotions';
import { CurrentUser } from '../../catalog/auth/current-user.decorator';
import { Roles } from '../../catalog/auth/roles.decorator';
import { JwtAuthGuard, type AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';
import { CreateCouponRequestSchema } from '../dto/create-coupon.dto';
import { UpdateCouponRequestSchema } from '../dto/update-coupon.dto';
import { parseRequest } from '../services/admin-support';
import { CouponAdminService } from '../services/coupon-admin.service';

const COUPON_EXAMPLE = {
  code: 'BFRIDAY30',
  type: 'percentage',
  value: 3000,
  min_amount: 500000,
  max_uses: 1000,
  max_uses_per_customer: 1,
  first_purchase_only: false,
  category_ids: [],
  starts_at: '2026-11-29T03:00:00Z',
  expires_at: '2026-11-30T03:00:00Z',
};
const COUPON_RESPONSE = { id: '00000000-0000-4000-8000-000000000040', ...COUPON_EXAMPLE, active: true, uses_count: 0 };

/** No hay DELETE: un cupón se da de baja con `PATCH { "active": false }`. */
@ApiTags('admin-promotions')
@ApiCookieAuth('access_token')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sin sesión' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: el rol no es admin ni marketing' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'marketing')
@Controller('admin/coupons')
export class AdminCouponsController {
  constructor(@Inject(CouponAdminService) private readonly coupons: CouponAdminService) {}

  @Post()
  @ApiOperation({ summary: 'Crear un cupón con sus límites de uso' })
  @ApiBody({ schema: { example: COUPON_EXAMPLE } })
  @ApiCreatedResponse({ description: 'Cupón creado', schema: { example: COUPON_RESPONSE } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiUnprocessableEntityResponse({ description: 'CODE_DUPLICATE: el código ya existe. SCOPE_NOT_FOUND: una categoría no existe' })
  create(@Body() body: unknown, @CurrentUser() user: AuthUser): Promise<Coupon> {
    return this.coupons.create(parseRequest(CreateCouponRequestSchema, body), user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Editar un cupón o darlo de baja con active: false' })
  @ApiBody({ schema: { example: { active: false } } })
  @ApiOkResponse({ description: 'Cupón actualizado', schema: { example: { ...COUPON_RESPONSE, active: false } } })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: datos inválidos' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: el cupón no existe' })
  @ApiUnprocessableEntityResponse({ description: 'CODE_DUPLICATE o SCOPE_NOT_FOUND' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() user: AuthUser): Promise<Coupon> {
    return this.coupons.update(id, parseRequest(UpdateCouponRequestSchema, body), user);
  }
}
