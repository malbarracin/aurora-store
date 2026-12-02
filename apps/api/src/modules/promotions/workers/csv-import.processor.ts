import { Inject, Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { PROMOTIONS_JOBS } from '../promotions.constants';
import { CsvImportService, type CsvImportJobData, type CsvImportResult } from '../services/csv-import.service';

/**
 * Job `promotions.csv-import`: crea los descuentos de las filas válidas.
 * Las filas inválidas no frenan el resto (CA-6.5, CA-6.6).
 */
@Injectable()
export class CsvImportProcessor {
  private readonly logger = new Logger(CsvImportProcessor.name);

  constructor(@Inject(CsvImportService) private readonly imports: CsvImportService) {}

  async handle(job: Job<CsvImportJobData>): Promise<CsvImportResult> {
    if (job.name !== PROMOTIONS_JOBS.CSV_IMPORT) {
      throw new UnrecoverableError(`Unknown promotions job: ${job.name}`);
    }
    if (!job.data || typeof job.data !== 'object') {
      throw new UnrecoverableError('promotions.csv-import requires import payload');
    }

    this.logger.log({
      msg: 'promotions.csv-import start',
      jobId: job.id,
      total_rows: job.data.total_rows,
      valid_rows: job.data.rows?.length ?? 0,
    });

    const result = await this.imports.process(job.data);

    this.logger.log({
      msg: 'promotions.csv-import completed',
      jobId: job.id,
      total_rows: result.total_rows,
      imported: result.imported,
      errors: result.errors.length,
    });

    return result;
  }
}
