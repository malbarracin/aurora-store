import { Body, Controller, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ReserveStockDto } from '../dto/reserve-stock.dto';
import { InternalTokenGuard } from '../guards/internal-token.guard';
import { StockService } from '../services/stock.service';

/**
 * Endpoints internos de stock (`/internal/stock/*`) para E6 Checkout.
 * Protegidos con `X-Internal-Token`; excluidos del OpenAPI público.
 */
@ApiExcludeController()
@UseGuards(InternalTokenGuard)
@Controller('internal/stock')
export class InternalStockController {
  constructor(@Inject(StockService) private readonly stock: StockService) {}

  @Post('reserve')
  reserve(@Body() body: ReserveStockDto) {
    return this.stock.reserve(body);
  }

  @Post('confirm/:reservationId')
  confirm(@Param('reservationId', ParseUUIDPipe) reservationId: string) {
    return this.stock.confirm(reservationId);
  }

  @Post('release/:reservationId')
  release(@Param('reservationId', ParseUUIDPipe) reservationId: string) {
    return this.stock.release(reservationId);
  }
}
