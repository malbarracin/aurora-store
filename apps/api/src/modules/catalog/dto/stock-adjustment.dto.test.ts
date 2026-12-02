import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { validationExceptionFactory } from '../../../common/validation-exception.factory';
import { StockAdjustmentDto } from './stock-adjustment.dto';

describe('StockAdjustmentDto validation', () => {
  it('CA-8.3 rejects missing reason with 422 El motivo es obligatorio', async () => {
    const dto = plainToInstance(StockAdjustmentDto, { delta: 2 });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'reason')).toBe(true);

    const exception = validationExceptionFactory(errors);
    expect(exception.getStatus()).toBe(422);
    const body = exception.getResponse() as { details: Record<string, string[]> };
    expect(body.details.reason?.some((msg) => /motivo es obligatorio/i.test(msg))).toBe(true);
  });

  it('CA-8.3 rejects empty reason with 422', async () => {
    const dto = plainToInstance(StockAdjustmentDto, { delta: 1, reason: '' });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'reason')).toBe(true);
  });

  it('CA-8.3 trims reason so whitespace-only fails validation', async () => {
    const dto = plainToInstance(StockAdjustmentDto, { delta: 1, reason: '   ' });
    expect(dto.reason).toBe('');
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'reason')).toBe(true);
  });

  it('rejects delta 0', async () => {
    const dto = plainToInstance(StockAdjustmentDto, { delta: 0, reason: 'sin cambio' });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'delta')).toBe(true);
  });

  it('accepts a valid adjustment payload', async () => {
    const dto = plainToInstance(StockAdjustmentDto, { delta: -2, reason: 'merma' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('trims reason before accepting a valid payload', async () => {
    const dto = plainToInstance(StockAdjustmentDto, { delta: 3, reason: '  inventario  ' });
    expect(dto.reason).toBe('inventario');
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });
});
