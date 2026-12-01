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
    response.setHeader('x-correlation-id', id);
    response.status(status).json({
      code: HttpStatus[status] ?? 'INTERNAL_SERVER_ERROR',
      message: status >= 500 ? 'Internal server error' : exception instanceof HttpException ? exception.message : 'Request failed',
      correlationId: id,
    });
  }
}
