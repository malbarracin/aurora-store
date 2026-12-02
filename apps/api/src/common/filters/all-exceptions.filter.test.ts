import { HttpException, HttpStatus } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('standard errors', () => {
  it.each([
    ['CA-3.3', new HttpException('Not Found', HttpStatus.NOT_FOUND), 404],
    ['RN-2', new Error('private stack and details'), 500],
    ['CA-3.4', new ThrottlerException('Too Many Requests'), 429],
  ])('%s returns the standard shape without a stack', (_criterion, error, status) => {
    const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
    const request = { headers: { 'x-correlation-id': 'test-id' } };
    const host = { switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }) } as unknown as ArgumentsHost;

    new AllExceptionsFilter().catch(error, host);

    expect(response.status).toHaveBeenCalledWith(status);
    expect(response.json).toHaveBeenCalledWith({
      code: HttpStatus[status], message: status === 500 ? 'Internal server error' : error.message, correlationId: 'test-id',
    });
    expect(response.setHeader).toHaveBeenCalledWith('x-correlation-id', 'test-id');
  });
});
