import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { CATALOG_JOBS, CATALOG_QUEUE } from '../catalog.constants';
import { StockService } from '../services/stock.service';

/** Intervalo del job repetible de expiración de reservas (CA-9.4). */
export const EXPIRE_RESERVATIONS_EVERY_MS = 60_000;

const EXPIRE_SCHEDULER_ID = 'catalog-expire-reservations';

/**
 * Job `catalog.expire-reservations`: libera reservas pending con TTL vencido
 * vía StockService y encola `stock.changed` (y `stock.back_in_stock` si aplica).
 * Al iniciar el módulo registra el scheduler cada 60 s (BullMQ upsertJobScheduler).
 */
@Injectable()
export class ExpirationProcessor implements OnModuleInit {
  private readonly logger = new Logger(ExpirationProcessor.name);

  constructor(
    @Inject(StockService) private readonly stock: StockService,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.catalogQueue.upsertJobScheduler(
      EXPIRE_SCHEDULER_ID,
      { every: EXPIRE_RESERVATIONS_EVERY_MS },
      {
        name: CATALOG_JOBS.EXPIRE_RESERVATIONS,
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: false,
        },
      },
    );
    this.logger.log({
      msg: 'catalog.expire-reservations scheduler registered',
      every_ms: EXPIRE_RESERVATIONS_EVERY_MS,
    });
  }

  async handle(job: Job): Promise<void> {
    const count = await this.stock.expirePendingReservations(new Date());
    this.logger.log({
      msg: 'catalog.expire-reservations completed',
      expired_count: count,
      jobId: job.id,
    });
  }
}
