import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateProductDto } from './create-product.dto';
import { validationExceptionFactory } from '../../../common/validation-exception.factory';

describe('CreateProductDto validation', () => {
  it('CA-5.4 rejects empty name and negative price_list with field errors as 422', async () => {
    const dto = plainToInstance(CreateProductDto, {
      name: '',
      price_list: -1,
      category_id: 'not-a-uuid',
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    const properties = errors.map((error) => error.property);
    expect(properties).toEqual(expect.arrayContaining(['name', 'price_list', 'category_id']));

    const exception = validationExceptionFactory(errors);
    expect(exception.getStatus()).toBe(422);
    const body = exception.getResponse() as { message: string; details: Record<string, string[]> };
    expect(body.message).toBe('Datos inválidos');
    expect(body.details.name).toBeDefined();
    expect(body.details.price_list).toBeDefined();
  });

  it('accepts a valid payload', async () => {
    const dto = plainToInstance(CreateProductDto, {
      name: 'Zapatilla',
      price_list: 1000,
      category_id: '550e8400-e29b-41d4-a716-446655440000',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });
});
