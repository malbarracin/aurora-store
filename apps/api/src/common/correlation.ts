import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export function correlationId(request: IncomingMessage): string {
  const existing = request.headers['x-correlation-id'];
  return typeof existing === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(existing) ? existing : randomUUID();
}
