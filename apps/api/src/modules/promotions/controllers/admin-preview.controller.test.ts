import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parsePreviewDate } from './admin-preview.controller';

describe('parsePreviewDate', () => {
  it('acepta fechas ISO-8601 con zona', () => {
    expect(parsePreviewDate('2026-11-29T03:00:00Z').toISOString()).toBe('2026-11-29T03:00:00.000Z');
    expect(parsePreviewDate('2026-11-29T00:00:00-03:00').toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });

  it('responde 400 INVALID_DATE si at no es ISO-8601', () => {
    expect(() => parsePreviewDate('mañana')).toThrow(HttpException);
    try {
      parsePreviewDate('2026-11-29');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(400);
      expect((error as HttpException).getResponse()).toMatchObject({ code: 'INVALID_DATE' });
    }
  });
});
