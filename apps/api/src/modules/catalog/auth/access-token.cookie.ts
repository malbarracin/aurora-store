import type { Request } from 'express';

export const ACCESS_TOKEN_COOKIE = 'access_token';

/** Lee la cookie `access_token` del header Cookie (misma estrategia que cuentas/E2). */
export function readAccessTokenCookie(request: Request): string | undefined {
  const header = request.headers.cookie;
  if (!header) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq);
    if (name !== ACCESS_TOKEN_COOKIE) continue;
    return decodeURIComponent(trimmed.slice(eq + 1));
  }
  return undefined;
}
