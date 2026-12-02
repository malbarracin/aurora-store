import { describe, expect, it } from 'vitest';
import { signAccessToken, verifyAccessToken } from './session';

describe('Session JWT', () => {
  it('firma y valida el payload del cliente', () => {
    const now = Math.floor(Date.now() / 1000);
    const token = signAccessToken({
      sub: 'account-1',
      email: 'ana@example.com',
      isEmailVerified: true,
      refreshTokenId: 'refresh-record-1',
      iat: now,
      exp: now + 900,
    }, 'una-clave-de-ejemplo-de-al-menos-32-caracteres');

    expect(verifyAccessToken(token, 'una-clave-de-ejemplo-de-al-menos-32-caracteres')).toMatchObject({
      sub: 'account-1',
      email: 'ana@example.com',
      isEmailVerified: true,
      refreshTokenId: 'refresh-record-1',
    });
  });

  it('rechaza una firma incorrecta', () => {
    const now = Math.floor(Date.now() / 1000);
    const token = signAccessToken({
      sub: 'account-1',
      email: 'ana@example.com',
      isEmailVerified: true,
      iat: now,
      exp: now + 900,
    }, 'una-clave-correcta-de-al-menos-32-caracteres');

    expect(verifyAccessToken(token, 'otra-clave-correcta-de-al-menos-32-caracteres')).toBeUndefined();
  });
});
