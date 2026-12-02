import { describe, expect, it } from 'vitest';
import { safeInternalHref, validateSeasonTheme } from './banner-validation';

describe('safeInternalHref', () => {
  it('acepta rutas internas del sitio', () => {
    expect(safeInternalHref('/campanas/black-friday')).toBe('/campanas/black-friday');
    expect(safeInternalHref('/')).toBe('/');
  });

  it('rechaza redirect abierto y caracteres peligrosos', () => {
    expect(safeInternalHref('https://evil.example')).toBeNull();
    expect(safeInternalHref('//evil.example')).toBeNull();
    expect(safeInternalHref('/\\evil')).toBeNull();
    expect(safeInternalHref('/%2fhost')).toBeNull();
    expect(safeInternalHref('/campanas\n/x')).toBeNull();
    expect(safeInternalHref('')).toBeNull();
    expect(safeInternalHref(null)).toBeNull();
  });
});

describe('validateSeasonTheme', () => {
  it('acepta solo los temas de temporada conocidos', () => {
    expect(validateSeasonTheme('black_friday')).toBe('black_friday');
    expect(validateSeasonTheme('default')).toBe('default');
    expect(validateSeasonTheme('halloween')).toBeNull();
    expect(validateSeasonTheme(12)).toBeNull();
  });
});
