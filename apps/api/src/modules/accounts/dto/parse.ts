import { HttpException } from '@nestjs/common';
import type { z } from 'zod';

export function parseZod<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => ({ field: issue.path.join('.') || 'body', message: issue.message }));
  throw new HttpException({ code: 'VALIDATION_ERROR', message: 'Datos inválidos', details }, 422);
}
