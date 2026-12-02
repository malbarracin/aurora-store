import { Controller, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalTokenGuard } from '../guards/internal-token.guard';

/**
 * Endpoints internos de stock (`/internal/stock/*`).
 * Las rutas se agregan en tareas posteriores; el controlador queda excluido del OpenAPI.
 */
@ApiExcludeController()
@UseGuards(InternalTokenGuard)
@Controller('internal/stock')
export class InternalStockController {}
