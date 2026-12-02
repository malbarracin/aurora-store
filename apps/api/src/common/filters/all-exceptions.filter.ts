import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { correlationId } from '../correlation';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const id = correlationId(request);
    const body = exception instanceof HttpException ? exception.getResponse() : undefined;
    const domain = typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string' ? body : undefined;
    response.setHeader('x-correlation-id', id);
    response.status(status).json({
      code: status >= 500 ? 'INTERNAL_SERVER_ERROR' : domain?.code ?? HttpStatus[status] ?? 'INTERNAL_SERVER_ERROR',
      message: status >= 500 ? 'Internal server error' : domain && 'message' in domain ? domain.message : exception instanceof HttpException ? exception.message : 'Request failed',
      ...(status < 500 && domain && 'details' in domain ? { details: domain.details } : {}),
      correlationId: id,
    });
  }
}
