import { UnrecoverableError, type Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { PROMOTIONS_JOBS } from '../promotions.constants';
import type { CsvImportJobData, CsvImportService } from '../services/csv-import.service';
import { CsvImportProcessor } from './csv-import.processor';

describe('CsvImportProcessor', () => {
  it('CA-6.5 / CA-6.6 procesa promotions.csv-import y devuelve el resultado del servicio', async () => {
    const result = {
      total_rows: 3,
      imported: 1,
      errors: [
        { row: 3, field: 'scope_id', reason: 'categoría no encontrada' },
        { row: 4, field: 'value', reason: 'debe ser mayor a 0' },
      ],
    };
    const imports = {
      process: vi.fn().mockResolvedValue(result),
    };
    const processor = new CsvImportProcessor(imports as unknown as CsvImportService);
    const data: CsvImportJobData = {
      total_rows: 3,
      rows: [],
      errors: [{ row: 2, field: 'value', reason: 'inválido' }],
      performed_by: '00000000-0000-4000-8000-0000000000ad',
      role: 'admin',
    };

    await expect(
      processor.handle({ id: 'job-csv', name: PROMOTIONS_JOBS.CSV_IMPORT, data } as Job<CsvImportJobData>),
    ).resolves.toEqual(result);
    expect(imports.process).toHaveBeenCalledWith(data);
  });

  it('rechaza job.name distinto de promotions.csv-import', async () => {
    const imports = { process: vi.fn() };
    const processor = new CsvImportProcessor(imports as unknown as CsvImportService);

    await expect(
      processor.handle({
        id: 'job-csv-bad',
        name: 'promotions.event',
        data: { total_rows: 0, rows: [], errors: [], performed_by: 'u', role: 'admin' },
      } as Job<CsvImportJobData>),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(imports.process).not.toHaveBeenCalled();
  });
});
