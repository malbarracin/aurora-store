import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { DiscountImportAccepted, DiscountImportStatus } from '@aurora/contracts/promotions';
import { CurrentUser } from '../../catalog/auth/current-user.decorator';
import { Roles } from '../../catalog/auth/roles.decorator';
import { JwtAuthGuard, type AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../../catalog/guards/roles.guard';
import { CSV_IMPORT_MAX_BYTES, CsvImportService } from '../services/csv-import.service';

const JOB_ID = '00000000-0000-4000-8000-000000000060';

@ApiTags('admin-promotions')
@ApiCookieAuth('access_token')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sin sesión' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: el rol no es admin ni marketing' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'marketing')
@Controller('admin/discounts/import')
export class AdminImportController {
  constructor(@Inject(CsvImportService) private readonly imports: CsvImportService) {}

  @Post()
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: CSV_IMPORT_MAX_BYTES, files: 1 } }))
  @ApiOperation({ summary: 'Carga masiva de descuentos por CSV (hasta 1000 filas, 1 MB); se procesa en segundo plano' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'CSV con encabezado type,value,scope,scope_id,starts_at,ends_at,campaign_id,non_combinable',
        },
      },
    },
  })
  @ApiAcceptedResponse({
    description: 'Importación aceptada',
    schema: {
      example: {
        job_id: JOB_ID,
        status: 'accepted',
        message: `Importación en proceso. Consultá el estado con GET /admin/discounts/import/${JOB_ID}`,
      },
    },
  })
  @ApiBadRequestResponse({ description: 'BAD_REQUEST: falta el archivo, está vacío, el encabezado no coincide o supera las 1000 filas' })
  @ApiUnprocessableEntityResponse({ description: 'NO_VALID_ROWS: ninguna fila tiene formato válido (details trae el motivo de cada una)' })
  upload(@UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: AuthUser): Promise<DiscountImportAccepted> {
    return this.imports.accept(file, user);
  }

  @Get(':job_id')
  @ApiOperation({ summary: 'Estado de una carga masiva: filas importadas y filas con error' })
  @ApiOkResponse({
    description: 'Estado del trabajo',
    schema: {
      example: {
        job_id: JOB_ID,
        status: 'completed',
        total_rows: 500,
        imported: 498,
        errors: [{ row: 12, field: 'value', reason: 'debe ser mayor a 0' }],
      },
    },
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: no hay una importación con ese job_id (se guardan 24 horas)' })
  status(@Param('job_id', ParseUUIDPipe) jobId: string): Promise<DiscountImportStatus> {
    return this.imports.status(jobId);
  }
}
