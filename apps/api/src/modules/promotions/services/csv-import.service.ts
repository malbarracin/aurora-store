import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  CreateDiscountRequestSchema,
  DISCOUNT_IMPORT_HEADER,
  DISCOUNT_IMPORT_MAX_ROWS,
  DiscountImportRowErrorSchema,
} from '@aurora/contracts/promotions';
import type {
  CreateDiscountRequest,
  DiscountImportAccepted,
  DiscountImportRowError,
  DiscountImportStatus,
} from '@aurora/contracts/promotions';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PROMOTIONS_JOBS, PROMOTIONS_QUEUE } from '../promotions.constants';
import { actorId } from './admin-support';
import { DiscountService } from './discount.service';

export const CSV_IMPORT_MAX_BYTES = 1024 * 1024;
const UNPROCESSABLE = 422;
const JOB_RETENTION_SECONDS = 24 * 60 * 60;
/** Una celda que empieza así se ejecuta como fórmula al abrir el archivo en una planilla. */
const FORMULA_START = /^[=+\-@]/;
const BOOLEAN_CELLS: Record<string, boolean> = { true: true, false: false, '': false };
const ROW_ERROR_FIELDS: Record<string, string> = { SCOPE_NOT_FOUND: 'scope_id', CAMPAIGN_NOT_FOUND: 'campaign_id' };

type Column = (typeof DISCOUNT_IMPORT_HEADER)[number];

export interface CsvDiscountRow {
  /** Línea del archivo (el encabezado es la 1). */
  row: number;
  discount: CreateDiscountRequest;
}

export interface ParsedDiscountCsv {
  total_rows: number;
  rows: CsvDiscountRow[];
  errors: DiscountImportRowError[];
}

/** Lo que viaja en el trabajo `promotions.csv-import`. */
export interface CsvImportJobData extends ParsedDiscountCsv {
  performed_by: string;
  role: AuthUser['role'];
}

const CsvImportResultSchema = z.object({
  total_rows: z.number().int().nonnegative(),
  imported: z.number().int().nonnegative(),
  errors: z.array(DiscountImportRowErrorSchema),
});
export type CsvImportResult = z.infer<typeof CsvImportResultSchema>;

/** Separa una línea por comas; una celda entre comillas puede traer comas y comillas dobladas. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted && char === '"' && line[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function rowError(row: number, field: string, reason: string): DiscountImportRowError {
  return { row, field, reason };
}

function parseRow(row: number, cells: string[]): CsvDiscountRow | DiscountImportRowError {
  if (cells.length !== DISCOUNT_IMPORT_HEADER.length) {
    return rowError(row, 'row', `se esperaban ${DISCOUNT_IMPORT_HEADER.length} columnas`);
  }
  const formula = cells.findIndex((cell) => FORMULA_START.test(cell));
  if (formula >= 0) {
    return rowError(row, DISCOUNT_IMPORT_HEADER[formula] ?? 'row', 'la celda no puede empezar con =, +, - o @');
  }
  const cell = Object.fromEntries(DISCOUNT_IMPORT_HEADER.map((column, index) => [column, cells[index] ?? ''])) as Record<
    Column,
    string
  >;
  const nonCombinable = BOOLEAN_CELLS[cell.non_combinable.toLowerCase()];
  if (nonCombinable === undefined) return rowError(row, 'non_combinable', 'tiene que ser true o false');

  const parsed = CreateDiscountRequestSchema.safeParse({
    type: cell.type,
    value: /^\d+$/.test(cell.value) ? Number(cell.value) : cell.value,
    scope: cell.scope,
    scope_id: cell.scope_id,
    starts_at: cell.starts_at,
    ends_at: cell.ends_at || null,
    campaign_id: cell.campaign_id || null,
    non_combinable: nonCombinable,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return rowError(row, issue?.path.join('.') || 'row', issue?.message ?? 'fila inválida');
  }
  return { row, discount: parsed.data };
}

/** Lee el CSV como texto y separa las filas con formato válido de las que no lo tienen. */
export function parseDiscountCsv(content: Buffer): ParsedDiscountCsv {
  if (content.includes(0)) throw new BadRequestException('El archivo no es un CSV de texto');
  const lines = content
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((text, index) => ({ text, row: index + 1 }))
    .filter((line) => line.text.trim() !== '');

  const [header, ...data] = lines;
  if (!header || data.length === 0) throw new BadRequestException('El CSV está vacío');
  if (splitCsvLine(header.text).join(',').toLowerCase() !== DISCOUNT_IMPORT_HEADER.join(',')) {
    throw new BadRequestException(`El encabezado tiene que ser: ${DISCOUNT_IMPORT_HEADER.join(',')}`);
  }
  if (data.length > DISCOUNT_IMPORT_MAX_ROWS) {
    throw new BadRequestException(`El CSV admite hasta ${DISCOUNT_IMPORT_MAX_ROWS} filas por carga`);
  }

  const rows: CsvDiscountRow[] = [];
  const errors: DiscountImportRowError[] = [];
  for (const line of data) {
    const result = parseRow(line.row, splitCsvLine(line.text));
    if ('discount' in result) rows.push(result);
    else errors.push(result);
  }
  return { total_rows: data.length, rows, errors };
}

function rowErrorFrom(row: number, error: HttpException): DiscountImportRowError {
  const body = error.getResponse();
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const details = Array.isArray(record.details) ? (record.details as Array<{ path?: string; message?: string }>) : [];
  const code = typeof record.code === 'string' ? record.code : '';
  return rowError(row, ROW_ERROR_FIELDS[code] ?? details[0]?.path ?? 'row', details[0]?.message ?? error.message);
}

/** RN-18: carga masiva de descuentos. El archivo se valida al subirlo y los descuentos se crean en segundo plano. */
@Injectable()
export class CsvImportService {
  private readonly logger = new Logger(CsvImportService.name);

  constructor(
    @InjectQueue(PROMOTIONS_QUEUE) private readonly queue: Queue,
    @Inject(DiscountService) private readonly discounts: DiscountService,
  ) {}

  /** Valida el formato del archivo y deja el trabajo en la cola. */
  async accept(file: Pick<Express.Multer.File, 'buffer' | 'originalname'> | undefined, user: AuthUser): Promise<DiscountImportAccepted> {
    const performedBy = actorId(user);
    if (!file || file.buffer.length === 0) throw new BadRequestException('Falta el archivo CSV en el campo file');
    if (!file.originalname.toLowerCase().endsWith('.csv')) throw new BadRequestException('El archivo tiene que ser .csv');

    const parsed = parseDiscountCsv(file.buffer);
    if (parsed.rows.length === 0) {
      throw new HttpException(
        { code: 'NO_VALID_ROWS', message: 'El CSV no tiene ninguna fila válida', details: parsed.errors },
        UNPROCESSABLE,
      );
    }

    const jobId = randomUUID();
    const data: CsvImportJobData = { ...parsed, performed_by: performedBy, role: user.role };
    // Un solo intento: reintentar el trabajo entero volvería a crear los descuentos que ya entraron.
    await this.queue.add(PROMOTIONS_JOBS.CSV_IMPORT, data, {
      jobId,
      attempts: 1,
      removeOnComplete: { age: JOB_RETENTION_SECONDS },
      removeOnFail: { age: JOB_RETENTION_SECONDS },
    });
    this.logger.log({ msg: 'Importación de descuentos aceptada', job_id: jobId, total_rows: parsed.total_rows, performed_by: performedBy });
    return {
      job_id: jobId,
      status: 'accepted',
      message: `Importación en proceso. Consultá el estado con GET /admin/discounts/import/${jobId}`,
    };
  }

  /** Crea los descuentos de las filas válidas; lo ejecuta el trabajo `promotions.csv-import`. */
  async process(data: CsvImportJobData): Promise<CsvImportResult> {
    const user: AuthUser = { sub: data.performed_by, role: data.role };
    const errors = [...data.errors];
    let imported = 0;
    for (const { row, discount } of data.rows) {
      try {
        await this.discounts.create(discount, user);
        imported += 1;
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        const failed = rowErrorFrom(row, error);
        errors.push(failed);
        this.logger.warn({ msg: 'Fila del CSV de descuentos rechazada', row, field: failed.field, reason: failed.reason });
      }
    }
    errors.sort((a, b) => a.row - b.row);
    return { total_rows: data.total_rows, imported, errors };
  }

  async status(jobId: string): Promise<DiscountImportStatus> {
    const job = await this.queue.getJob(jobId);
    if (!job || job.name !== PROMOTIONS_JOBS.CSV_IMPORT) throw new NotFoundException('Importación no encontrada');
    const data = job.data as CsvImportJobData;
    const state = await job.getState();
    const result = CsvImportResultSchema.safeParse(job.returnvalue);

    if (state === 'completed' && result.success) return { job_id: jobId, status: 'completed', ...result.data };
    const status = state === 'failed' || state === 'completed' ? 'failed' : 'processing';
    return { job_id: jobId, status, total_rows: data.total_rows, imported: 0, errors: data.errors };
  }
}
