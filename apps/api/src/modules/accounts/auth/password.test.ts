import { describe, expect, it } from 'vitest';
import { isWeakPassword } from './password';

describe('password strength', () => {
  it('CA-1.3 rejects short and common passwords without case sensitivity', () => {
    expect(isWeakPassword('1234567')).toBe(true);
    expect(isWeakPassword('PASSWORD')).toBe(true);
    expect(isWeakPassword('Nube!salta72-rio-azul')).toBe(false);
  });
});
