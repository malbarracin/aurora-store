import { Body, Controller, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { DecrementFlashStockResponse } from '@aurora/contracts/promotions';
import { InternalTokenGuard } from '../../catalog/guards/internal-token.guard';
import { DecrementFlashStockRequestSchema } from '../dto/decrement-flash-stock.dto';
import { parseRequest } from '../services/admin-support';
import { FlashOfferService } from '../services/flash-offer.service';

/**
 * Endpoints internos de stock de oferta relámpago (`/internal/promotions/flash-stock/*`)
 * para E6 Checkout. Protegidos con `X-Internal-Token`; excluidos del OpenAPI público.
 */
@ApiExcludeController()
@UseGuards(InternalTokenGuard)
@Controller('internal/promotions/flash-stock')
export class InternalFlashController {
  constructor(@Inject(FlashOfferService) private readonly flashOffers: FlashOfferService) {}

  @Post('decrement')
  decrement(@Body() body: unknown): Promise<DecrementFlashStockResponse> {
    return this.flashOffers.decrementStock(parseRequest(DecrementFlashStockRequestSchema, body));
  }
}
