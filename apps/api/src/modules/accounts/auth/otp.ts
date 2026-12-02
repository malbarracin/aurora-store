import { createHash, randomUUID } from 'node:crypto';

/** Generate an opaque, single-use token. Only its digest belongs in PostgreSQL. */
export function createOtp(): { token: string; tokenHash: string } {
  const token = randomUUID();
  return { token, tokenHash: hashOtp(token) };
}

export function hashOtp(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
