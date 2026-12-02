import { BadRequestException, HttpException } from '@nestjs/common';
import { DISCOUNT_IMPORT_HEADER, DISCOUNT_IMPORT_MAX_ROWS } from '@aurora/contracts/promotions';
import { describe, expect, it, vi } from 'vitest';
import { parseDiscountCsv, splitCsvLine, CsvImportService, type CsvImportJobData } from './csv-import.service';
import type { DiscountService } from './discount.service';
import type { Queue } from 'bullmq';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';

const HEADER = DISCOUNT_IMPORT_HEADER.join(',');
const SCOPE = '00000000-0000-4000-8000-000000000010';
const START = '2026-11-29T03:00:00.000Z';
const END = '2026-11-30T03:00:00.000Z';
const USER: AuthUser = { sub: '00000000-0000-4000-8000-0000000000ad', role: 'admin' };

function row(overrides: Partial<Record<(typeof DISCOUNT_IMPORT_HEADER)[number], string>> = {}): string {
  const cells = {
    type: 'percentage',
    value: '3000',
    scope: 'category',
    scope_id: SCOPE,
    starts_at: START,
    ends_at: END,
    campaign_id: '',
    non_combinable: 'false',
    ...overrides,
  };
  return DISCOUNT_IMPORT_HEADER.map((column) => cells[column]).join(',');
}

describe('parseDiscountCsv', () => {
  it('CA-6.6 acepta filas válidas y reporta errores de las inválidas', () => {
    const content = Buffer.from(
      [HEADER, row(), row({ scope_id: 'no-uuid' }), row({ type: 'percentage', value: 'abc' })].join('\n'),
    );
    const parsed = parseDiscountCsv(content);
    expect(parsed.total_rows).toBe(3);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 3, field: 'scope_id' }),
        expect.objectContaining({ row: 4, field: 'value' }),
      ]),
    );
  });

  it('RN-18 / seguridad: rechaza celdas que empiezan con =, +, - o @', () => {
    const content = Buffer.from([HEADER, row({ value: '=CMD()' }), row({ scope_id: '+123' }), row({ type: '@SUM' })].join('\n'));
    const parsed = parseDiscountCsv(content);
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.errors.every((error) => error.reason.includes('=, +, - o @'))).toBe(true);
  });

  it('rechaza CSV vacío, encabezado incorrecto y más de 1000 filas', () => {
    expect(() => parseDiscountCsv(Buffer.from(''))).toThrow(BadRequestException);
    expect(() => parseDiscountCsv(Buffer.from('a,b\n1,2'))).toThrow(BadRequestException);
    const tooMany = [HEADER, ...Array.from({ length: DISCOUNT_IMPORT_MAX_ROWS + 1 }, () => row())].join('\n');
    expect(() => parseDiscountCsv(Buffer.from(tooMany))).toThrow(/1000/);
  });

  it('splitCsvLine respeta comillas y comas internas', () => {
    expect(splitCsvLine('a,"b,c",d')).toEqual(['a', 'b,c', 'd']);
    expect(splitCsvLine('a,"b""c",d')).toEqual(['a', 'b"c', 'd']);
  });
});

describe('CsvImportService', () => {
  it('CA-6.5 accept encola el job (202) y process importa las filas válidas junto a errores', async () => {
    const queue = {
      add: vi.fn(async (_name: string, _data: unknown, opts: { jobId: string }) => ({ id: opts.jobId })),
      getJob: vi.fn(),
    };
    const discounts = {
      create: vi.fn(async () => ({ id: 'd1' })),
    };
    const service = new CsvImportService(queue as unknown as Queue, discounts as unknown as DiscountService);
    const csv = Buffer.from([HEADER, row(), row({ value: '=1+1' })].join('\n'));

    const accepted = await service.accept({ buffer: csv, originalname: 'descuentos.csv' }, USER);
    expect(accepted.status).toBe('accepted');
    expect(queue.add).toHaveBeenCalledWith(
      'promotions.csv-import',
      expect.objectContaining({ total_rows: 2, rows: expect.any(Array), errors: expect.any(Array) }),
      expect.objectContaining({ jobId: accepted.job_id, attempts: 1 }),
    );

    const jobData = (queue.add.mock.calls[0]?.[1] ?? {}) as CsvImportJobData;
    const result = await service.process(jobData);
    expect(result.imported).toBe(1);
    expect(result.errors.some((error) => error.reason.includes('=, +, - o @'))).toBe(true);
  });

  it('CA-6.6 accept responde 422 NO_VALID_ROWS si ninguna fila sirve', async () => {
    const service = new CsvImportService({ add: vi.fn() } as unknown as Queue, { create: vi.fn() } as unknown as DiscountService);
    const csv = Buffer.from([HEADER, row({ value: '=1' })].join('\n'));
    await expect(service.accept({ buffer: csv, originalname: 'bad.csv' }, USER)).rejects.toSatisfy(
      (error: unknown) => error instanceof HttpException && error.getStatus() === 422,
    );
  });

  it('GET /admin/discounts/import/:job_id: status completed y processing; 404 si no existe', async () => {
    const jobId = '00000000-0000-4000-8000-000000000060';
    const completedJob = {
      name: 'promotions.csv-import',
      data: { total_rows: 2, rows: [], errors: [], performed_by: USER.sub, role: USER.role },
      returnvalue: { total_rows: 2, imported: 1, errors: [{ row: 2, field: 'value', reason: 'inválido' }] },
      getState: vi.fn(async () => 'completed' as const),
    };
    const processingJob = {
      name: 'promotions.csv-import',
      data: { total_rows: 2, rows: [], errors: [{ row: 2, field: 'value', reason: 'inválido' }], performed_by: USER.sub, role: USER.role },
      returnvalue: null,
      getState: vi.fn(async () => 'active' as const),
    };
    const queue = {
      add: vi.fn(),
      getJob: vi.fn(async (id: string) => {
        if (id === jobId) return completedJob;
        if (id === '00000000-0000-4000-8000-000000000061') return processingJob;
        return undefined;
      }),
    };
    const service = new CsvImportService(queue as unknown as Queue, { create: vi.fn() } as unknown as DiscountService);

    await expect(service.status(jobId)).resolves.toEqual({
      job_id: jobId,
      status: 'completed',
      total_rows: 2,
      imported: 1,
      errors: [{ row: 2, field: 'value', reason: 'inválido' }],
    });
    await expect(service.status('00000000-0000-4000-8000-000000000061')).resolves.toMatchObject({
      job_id: '00000000-0000-4000-8000-000000000061',
      status: 'processing',
      total_rows: 2,
      imported: 0,
    });
    await expect(service.status('00000000-0000-4000-8000-000000000099')).rejects.toThrow(/Importación no encontrada/);
  });
});
