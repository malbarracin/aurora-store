import { BadRequestException } from '@nestjs/common';
import type { ZodType } from 'zod';

/** Valida lo que entra (cuerpo o consulta) contra su esquema; si no pasa, 400 con el campo y el motivo. */
export function parseRequest<T>(schema: ZodType<T>, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      message,
      details: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
  return result.data;
}
