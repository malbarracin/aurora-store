import { randomUUID } from 'node:crypto';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CurrentClient, GuestIdParam, SessionGuard } from '../../index';
import type { startHarness } from './harness';
import { validRegistration } from './harness';

// El alta de cuentas de prueba no debe chocar con el límite de registros por minuto (se prueba aparte).
process.env.THROTTLE_REGISTER_LIMIT = '1000';

export type Harness = Awaited<ReturnType<typeof startHarness>>;
export const JWT_SECRET = 'test-secret-at-least-32-characters-long';
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Controlador de otro módulo que consume el contrato exportado (guard y decoradores). */
export class ProbeController {
  me(client: unknown) { return client; }
  guest(guestId: string | undefined) { return { guestId: guestId ?? null }; }
}
const proto = ProbeController.prototype;
Controller('probe')(ProbeController);
Get('me')(proto, 'me', Object.getOwnPropertyDescriptor(proto, 'me')!);
UseGuards(SessionGuard)(proto, 'me', Object.getOwnPropertyDescriptor(proto, 'me')!);
CurrentClient()(proto, 'me', 0);
Get('guest')(proto, 'guest', Object.getOwnPropertyDescriptor(proto, 'guest')!);
GuestIdParam()(proto, 'guest', 0);

export const uniqueEmail = (prefix: string) => `${prefix}-${randomUUID()}@example.com`;

export function call(h: Harness, method: 'GET' | 'POST', path: string, options: { cookie?: string; body?: unknown } = {}) {
  return fetch(`${h.base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'test', ...(options.cookie ? { cookie: options.cookie } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

/** Cabecera Set-Cookie completa de una cookie, o undefined si la respuesta no la establece. */
export const setCookie = (response: Response, name: string) => response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
/** Par `nombre=valor` listo para reenviar en la cabecera Cookie. */
export const cookiePair = (response: Response, name: string) => {
  const header = setCookie(response, name);
  if (!header) throw new Error(`La respuesta no establece la cookie ${name}`);
  return header.split(';')[0]!;
};
export const cookieValue = (response: Response, name: string) => cookiePair(response, name).slice(name.length + 1);
export const isCleared = (response: Response, name: string) => (setCookie(response, name) ?? '').includes('Expires=Thu, 01 Jan 1970');

export async function registerAccount(h: Harness, prefix: string) {
  const registration = validRegistration(uniqueEmail(prefix));
  const response = await h.post('/auth/register', registration);
  if (response.status !== 201) throw new Error(`Registro falló: ${response.status}`);
  const account = await h.db.account.findUniqueOrThrow({ where: { email: registration.email } });
  return { registration, account };
}

export async function verifiedAccount(h: Harness, prefix: string) {
  const created = await registerAccount(h, prefix);
  const token = (await h.events()).find((e) => e.event === 'account.email_verification_requested' && e.accountId === created.account.id)?.token;
  const response = await h.post('/auth/verify-email', { token });
  if (response.status !== 200) throw new Error(`Verificación falló: ${response.status}`);
  return created;
}

export const loggedInEvents = async (h: Harness, accountId: string) =>
  (await h.queue.getJobs(['waiting', 'delayed'])).filter((job) => job.name === 'account.logged_in' && job.data.accountId === accountId).map((job) => job.data as { event: string; accountId: string; guestId?: string; correlationId: string });

export const signAccess = (payload: Record<string, unknown>, options: { secret?: string; expiresIn?: number } = {}) =>
  new JwtService().sign(payload, { secret: options.secret ?? JWT_SECRET, expiresIn: options.expiresIn ?? 900, algorithm: 'HS256' });

export const decodeJwt = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown> & { iat: number; exp: number };
