import { createHash, randomUUID } from 'node:crypto';

/** Generate an opaque, single-use token. Only its digest belongs in PostgreSQL. */
export function createOtp(): { token: string; tokenHash: string } {
  const token = randomUUID();
  return { token, tokenHash: hashOtp(token) };
}

/**
 * Filtro de los enlaces pendientes que dejan de servir cuando cambian las credenciales de la cuenta
 * (contraseña o email): recuperación de contraseña y cambio de email.
 */
export function pendingCredentialTokens(accountId: string) {
  return { accountId, usedAt: null, type: { in: ['PASSWORD_RESET', 'EMAIL_CHANGE'] as Array<'PASSWORD_RESET' | 'EMAIL_CHANGE'> } };
}

export function hashOtp(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
