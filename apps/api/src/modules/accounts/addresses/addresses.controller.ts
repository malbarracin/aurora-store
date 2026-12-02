import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SessionGuard } from '../auth/guards/session.guard';
import { CurrentClient, type ClientPayload } from '../decorators/current-client.decorator';
import { parseCreateAddress } from '../dto/create-address.dto';
import { parseUpdateAddress } from '../dto/update-address.dto';
import { AddressesService } from './addresses.service';

const errorSchema = (...codes: string[]) => ({ type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, enum: codes, example: codes[0] }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } });

const addressProperties = {
  id: { type: 'string' as const, example: 'ckx0a1b2c3d4e5f' },
  label: { type: 'string' as const, maxLength: 60 },
  street: { type: 'string' as const, maxLength: 120 },
  number: { type: 'string' as const, maxLength: 10 },
  floor: { type: 'string' as const, maxLength: 10 },
  apartment: { type: 'string' as const, maxLength: 10 },
  city: { type: 'string' as const, maxLength: 60 },
  province: { type: 'string' as const, maxLength: 60 },
  postalCode: { type: 'string' as const, pattern: '^\\d{4}$', example: '2000' },
  country: { type: 'string' as const, pattern: '^[A-Z]{2}$', example: 'AR' },
  isDefault: { type: 'boolean' as const },
  createdAt: { type: 'string' as const, format: 'date-time' },
  updatedAt: { type: 'string' as const, format: 'date-time' },
};

const addressBody = {
  type: 'object' as const,
  properties: {
    label: { type: 'string' as const, maxLength: 60 },
    street: { type: 'string' as const, minLength: 1, maxLength: 120 },
    number: { type: 'string' as const, minLength: 1, maxLength: 10 },
    floor: { type: 'string' as const, maxLength: 10 },
    apartment: { type: 'string' as const, maxLength: 10 },
    city: { type: 'string' as const, maxLength: 60 },
    province: { type: 'string' as const, maxLength: 60 },
    postalCode: { type: 'string' as const, pattern: '^\\d{4}$', example: '2000' },
    country: { type: 'string' as const, pattern: '^[A-Z]{2}$', default: 'AR', example: 'AR' },
    isDefault: { type: 'boolean' as const, default: false },
  },
};

const addressResponse = { type: 'object' as const, required: ['id', 'street', 'number', 'city', 'province', 'postalCode', 'country', 'isDefault', 'createdAt', 'updatedAt'], properties: addressProperties };

@ApiTags('accounts')
@Controller('me/addresses')
@UseGuards(SessionGuard)
export class AddressesController {
  constructor(@Inject(AddressesService) private readonly addresses: AddressesService) {}

  @Get()
  @ApiOperation({ summary: 'Lista las direcciones del cliente autenticado' })
  @ApiResponse({ status: 200, description: 'Direcciones del cliente', schema: { type: 'array', items: addressResponse } })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  list(@CurrentClient() client: ClientPayload): Promise<unknown> {
    return this.addresses.list(client.id);
  }

  @Post()
  @ApiOperation({ summary: 'Agrega una dirección' })
  @ApiBody({ schema: { ...addressBody, required: ['street', 'number', 'city', 'province', 'postalCode'] } })
  @ApiResponse({ status: 201, description: 'Dirección creada', schema: addressResponse })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  create(@Body() body: unknown, @CurrentClient() client: ClientPayload): Promise<unknown> {
    return this.addresses.create(client.id, parseCreateAddress(body));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Actualiza una dirección propia' })
  @ApiParam({ name: 'id', description: 'Identificador de la dirección' })
  @ApiBody({ schema: addressBody })
  @ApiResponse({ status: 200, description: 'Dirección actualizada', schema: addressResponse })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  @ApiResponse({ status: 404, description: 'No existe o no es del cliente', schema: errorSchema('NOT_FOUND') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  update(@Param('id') id: string, @Body() body: unknown, @CurrentClient() client: ClientPayload): Promise<unknown> {
    return this.addresses.update(client.id, id, parseUpdateAddress(body));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Borra una dirección propia' })
  @ApiParam({ name: 'id', description: 'Identificador de la dirección' })
  @ApiResponse({ status: 200, description: 'Dirección borrada', schema: { type: 'object', required: ['message'], properties: { message: { type: 'string', example: 'Dirección eliminada' } } } })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  @ApiResponse({ status: 404, description: 'No existe o no es del cliente', schema: errorSchema('NOT_FOUND') })
  remove(@Param('id') id: string, @CurrentClient() client: ClientPayload): Promise<unknown> {
    return this.addresses.remove(client.id, id);
  }
}
