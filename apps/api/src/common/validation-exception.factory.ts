import { UnprocessableEntityException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

function flattenErrors(errors: ValidationError[], parent = ''): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const error of errors) {
    const path = parent ? `${parent}.${error.property}` : error.property;
    if (error.constraints) {
      result[path] = Object.values(error.constraints);
    }
    if (error.children && error.children.length > 0) {
      Object.assign(result, flattenErrors(error.children, path));
    }
  }
  return result;
}

/** Convierte errores de class-validator en HTTP 422 con detalle por campo. */
export function validationExceptionFactory(errors: ValidationError[]): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: 'Datos inválidos',
    details: flattenErrors(errors),
  });
}
