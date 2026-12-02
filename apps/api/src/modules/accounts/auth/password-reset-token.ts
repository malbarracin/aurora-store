import { createHash, randomBytes } from 'node:crypto';

/** Los tokens en claro solo se entregan al consumidor del evento de correo. */
export function createPasswordResetToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashPasswordResetToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
