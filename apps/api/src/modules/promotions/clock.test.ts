import { describe, expect, it } from 'vitest';
import { dateProviderFromEnv, systemDateProvider } from './clock';

describe('dateProviderFromEnv', () => {
  it('congela el reloj con PROMOTIONS_CLOCK_NOW válido', () => {
    const clock = dateProviderFromEnv({ PROMOTIONS_CLOCK_NOW: '2026-11-29T03:00:00.000Z' });
    expect(clock.now().toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });

  it('usa el reloj del sistema si la variable falta o es inválida', () => {
    expect(dateProviderFromEnv({})).toBe(systemDateProvider);
    expect(dateProviderFromEnv({ PROMOTIONS_CLOCK_NOW: 'no-es-fecha' })).toBe(systemDateProvider);
  });
});
