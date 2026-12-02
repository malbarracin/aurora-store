import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { correlationId } from '../correlation';

/** Código de dominio estable que un módulo puede mandar en el cuerpo de su excepción (p. ej. EMPTY_CART). */
const DOMAIN_CODE = /^[A-Z][A-Z0-9_]{2,63}$/;

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const id = correlationId(request);
    response.setHeader('x-correlation-id', id);

    let message: string =
      status >= 500
        ? 'Internal server error'
        : exception instanceof HttpException
          ? exception.message
          : 'Request failed';
    let details: unknown;
    let code: string = HttpStatus[status] ?? 'INTERNAL_SERVER_ERROR';

    if (exception instanceof HttpException && status < 500) {
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        if (typeof record.message === 'string') {
          message = record.message;
        } else if (Array.isArray(record.message)) {
          message = record.message.join('; ');
        }
        if (typeof record.code === 'string' && DOMAIN_CODE.test(record.code)) {
          code = record.code;
        }
        if ('details' in record) {
          details = record.details;
        }
      }
    }

    response.status(status).json({
      code,
      message,
      correlationId: id,
      ...(details !== undefined ? { details } : {}),
    });
  }
}
