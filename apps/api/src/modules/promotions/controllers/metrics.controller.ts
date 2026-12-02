import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PromotionsMetricsService } from '../metrics/promotions.metrics';

/** Expone las métricas Prometheus del módulo de promociones. */
@ApiTags('metrics')
@Controller('metrics')
export class MetricsController {
  constructor(@Inject(PromotionsMetricsService) private readonly metrics: PromotionsMetricsService) {}

  @Get()
  @ApiOperation({ summary: 'Métricas Prometheus (promotions y defaults del proceso)' })
  @ApiOkResponse({ description: 'Texto en formato exposition de Prometheus' })
  async scrape(@Res() response: Response): Promise<void> {
    response.setHeader('Content-Type', this.metrics.contentType());
    response.send(await this.metrics.metricsText());
  }
}
