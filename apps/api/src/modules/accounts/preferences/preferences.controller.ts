import { Body, Controller, Get, Inject, Patch, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SessionGuard } from '../auth/guards/session.guard';
import { CurrentClient, type ClientPayload } from '../decorators/current-client.decorator';
import { parseUpdatePreferences } from '../dto/update-preferences.dto';
import { PreferencesService } from './preferences.service';

const errorSchema = (...codes: string[]) => ({ type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, enum: codes, example: codes[0] }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } });

const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'];

const preferencesResponse = {
  type: 'object' as const,
  required: ['newsletter', 'defaultSize'],
  properties: {
    newsletter: { type: 'boolean' as const, example: false },
    defaultSize: { type: 'string' as const, nullable: true, enum: sizes, example: 'M' },
  },
};

@ApiTags('accounts')
@Controller('me/preferences')
@UseGuards(SessionGuard)
export class PreferencesController {
  constructor(@Inject(PreferencesService) private readonly preferences: PreferencesService) {}

  @Get()
  @ApiOperation({ summary: 'Lee las preferencias del cliente autenticado' })
  @ApiResponse({ status: 200, description: 'Preferencias del cliente', schema: preferencesResponse })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  get(@CurrentClient() client: ClientPayload): Promise<unknown> {
    return this.preferences.get(client.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Actualiza las preferencias del cliente autenticado' })
  @ApiBody({ schema: { type: 'object', properties: { newsletter: { type: 'boolean' }, defaultSize: { type: 'string', nullable: true, enum: sizes } } } })
  @ApiResponse({ status: 200, description: 'Preferencias actualizadas', schema: preferencesResponse })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  update(@Body() body: unknown, @CurrentClient() client: ClientPayload): Promise<unknown> {
    return this.preferences.update(client.id, parseUpdatePreferences(body));
  }
}
