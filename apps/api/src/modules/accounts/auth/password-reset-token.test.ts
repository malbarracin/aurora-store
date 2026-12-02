import { describe, expect, it } from 'vitest';
import { createPasswordResetToken, hashPasswordResetToken } from './password-reset-token';

describe('token de recuperación', () => {
  it('genera tokens distintos y guarda su digest SHA-256 (CA-6.1)', () => {
    const first = createPasswordResetToken();
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(createPasswordResetToken()).not.toBe(first);
    expect(hashPasswordResetToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
