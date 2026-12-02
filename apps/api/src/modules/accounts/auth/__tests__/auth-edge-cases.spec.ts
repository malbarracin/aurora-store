import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashOtp } from '../otp';
import { startHarness, validRegistration } from './harness';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('registro y verificación: bordes, errores y concurrencia', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  beforeAll(async () => {
    process.env.THROTTLE_REGISTER_LIMIT = '1000';
    h = await startHarness();
  });
  afterAll(async () => { await h?.close(); });

  const newEmail = () => `${randomUUID()}@example.com`;
  async function registered() {
    const email = newEmail();
    expect((await h.post('/auth/register', validRegistration(email))).status).toBe(201);
    const event = (await h.events()).find((item) => item.email === email && item.token);
    return { email, token: event!.token!, accountId: event!.accountId };
  }
  const eventsOf = async (accountId: string) => (await h.events()).filter((event) => event.accountId === accountId);

  it('CA-1.1 responde 201 con el mensaje acordado', async () => {
    const response = await h.post('/auth/register', validRegistration(newEmail()));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ message: 'Verificá tu email para activar la cuenta' });
  });

  it('CA-1.1 guarda el email en minúsculas y solo el pedido de verificación lleva el token (UUID v4)', async () => {
    const email = newEmail();
    expect((await h.post('/auth/register', validRegistration(email.toUpperCase()))).status).toBe(201);
    const account = await h.db.account.findUniqueOrThrow({ where: { email } });
    expect(account.email).toBe(email);
    expect(account.acceptedTermsAt).toBeInstanceOf(Date);
    const events = await eventsOf(account.id);
    const registeredEvent = events.find((event) => event.event === 'account.registered')!;
    const verification = events.find((event) => event.event === 'account.email_verification_requested')!;
    expect(registeredEvent.token).toBeUndefined();
    expect(verification.email).toBe(email);
    expect(verification.token).toMatch(UUID_V4);
  });

  it('CA-1.1 sin newsletter la preferencia queda en false y el token vence a las 24 h', async () => {
    const email = newEmail();
    const data: Record<string, unknown> = validRegistration(email);
    delete data.newsletter;
    const before = Date.now();
    expect((await h.post('/auth/register', data)).status).toBe(201);
    const account = await h.db.account.findUniqueOrThrow({ where: { email }, include: { preference: true, oneTimeTokens: true } });
    expect(account.preference?.newsletter).toBe(false);
    expect(account.oneTimeTokens).toHaveLength(1);
    expect(account.oneTimeTokens[0]!.type).toBe('EMAIL_VERIFICATION');
    const ttl = account.oneTimeTokens[0]!.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(24 * 3_600_000 - 60_000);
    expect(ttl).toBeLessThan(24 * 3_600_000 + 60_000);
  });

  it('CA-1.1 la respuesta no devuelve el hash de la contraseña ni el token', async () => {
    const email = newEmail();
    const response = await h.post('/auth/register', validRegistration(email));
    const text = await response.text();
    const account = await h.db.account.findUniqueOrThrow({ where: { email } });
    const token = (await eventsOf(account.id)).find((event) => event.token)!.token!;
    expect(text).not.toContain(token);
    expect(text).not.toContain('argon2');
  });

  it('CA-1.1 acepta una contraseña de exactamente 8 caracteres que no está filtrada', async () => {
    const response = await h.post('/auth/register', { ...validRegistration(newEmail()), password: 'xK9#mQ2$' });
    expect(response.status).toBe(201);
  });

  it('CA-1.2 dos registros simultáneos con el mismo email: uno 201 y el otro 409 EMAIL_TAKEN', async () => {
    const email = newEmail();
    const responses = await Promise.all([h.post('/auth/register', validRegistration(email)), h.post('/auth/register', validRegistration(email))]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const conflict = await responses.find((response) => response.status === 409)!.json();
    expect(conflict).toMatchObject({ code: 'EMAIL_TAKEN', message: expect.any(String), correlationId: 'test' });
    expect(await h.db.account.count({ where: { email } })).toBe(1);
  });

  it('CA-1.2 el duplicado no emite eventos nuevos', async () => {
    const { email } = await registered();
    const total = (await h.events()).length;
    expect((await h.post('/auth/register', validRegistration(email))).status).toBe(409);
    expect(await h.events()).toHaveLength(total);
  });

  it('CA-1.3 una contraseña filtrada de 8 o más caracteres no crea la cuenta', async () => {
    for (const password of ['password', 'Password', '12345678', 'qwerty123']) {
      const email = newEmail();
      const response = await h.post('/auth/register', { ...validRegistration(email), password });
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: 'WEAK_PASSWORD', correlationId: 'test' });
      expect(await h.db.account.count({ where: { email } })).toBe(0);
    }
  });

  it('CA-1.4 sin el campo acceptTerms responde 422 TERMS_REQUIRED y no crea la cuenta', async () => {
    const email = newEmail();
    const data: Record<string, unknown> = validRegistration(email);
    delete data.acceptTerms;
    const response = await h.post('/auth/register', data);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'TERMS_REQUIRED' });
    expect(await h.db.account.count({ where: { email } })).toBe(0);
  });

  it.each([
    ['falta firstName', { firstName: undefined }, ['firstName']],
    ['lastName vacío', { lastName: '' }, ['lastName']],
    ['firstName de más de 60 caracteres', { firstName: 'a'.repeat(61) }, ['firstName']],
    ['email de tipo incorrecto', { email: 42 }, ['email']],
    ['falta email', { email: undefined }, ['email']],
    ['password de tipo incorrecto', { password: 12345678 }, ['password']],
    ['newsletter de tipo incorrecto', { newsletter: 'si' }, ['newsletter']],
    ['varios a la vez', { firstName: '', lastName: 7, email: 'no-es-email' }, ['firstName', 'lastName', 'email']],
  ])('CA-1.5 %s → 422 VALIDATION_ERROR con el campo en details', async (_name, override, fields) => {
    const response = await h.post('/auth/register', { ...validRegistration(newEmail()), ...override });
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.any(String), correlationId: 'test' });
    expect(body.details).toEqual(expect.arrayContaining(fields.map((field) => ({ field, message: expect.any(String) }))));
  });

  it.each([['objeto vacío', {}], ['null', null], ['una lista', []], ['un texto', 'hola']])(
    'CA-1.5 cuerpo inválido (%s) → error del cliente y nunca 500', async (_name, body) => {
      const response = await h.post('/auth/register', body);
      expect([400, 422]).toContain(response.status);
      expect(await response.json()).toMatchObject({ code: expect.any(String), correlationId: 'test' });
    });

  it('CA-2.1 responde 200 con mensaje y marca la cuenta como verificada', async () => {
    const { token, accountId } = await registered();
    const response = await h.post('/auth/verify-email', { token });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: expect.any(String) });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: accountId } })).isEmailVerified).toBe(true);
  });

  it('CA-2.2 el mismo token usado dos veces seguidas: la segunda es 400 TOKEN_EXPIRED', async () => {
    const { token } = await registered();
    expect((await h.post('/auth/verify-email', { token })).status).toBe(200);
    const second = await h.post('/auth/verify-email', { token });
    expect(second.status).toBe(400);
    expect(await second.json()).toMatchObject({ code: 'TOKEN_EXPIRED', message: expect.any(String), correlationId: 'test' });
  });

  it('CA-2.2 un token vencido no verifica la cuenta ni queda marcado como usado', async () => {
    const { token, accountId } = await registered();
    await h.db.oneTimeToken.update({ where: { tokenHash: hashOtp(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const response = await h.post('/auth/verify-email', { token });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: accountId } })).isEmailVerified).toBe(false);
    expect((await h.db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: hashOtp(token) } })).usedAt).toBeNull();
  });

  it('CA-2.2 cinco usos simultáneos del mismo token: solo uno tiene éxito', async () => {
    const { token } = await registered();
    const responses = await Promise.all(Array.from({ length: 5 }, () => h.post('/auth/verify-email', { token })));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 400, 400, 400, 400]);
  });

  it('CA-2.3 el hash guardado no sirve como token y un token de otro tipo es TOKEN_INVALID', async () => {
    const { token, accountId } = await registered();
    const withHash = await h.post('/auth/verify-email', { token: hashOtp(token) });
    expect(withHash.status).toBe(400);
    expect(await withHash.json()).toMatchObject({ code: 'TOKEN_INVALID' });
    const reset = randomUUID();
    await h.db.oneTimeToken.create({ data: { accountId, tokenHash: hashOtp(reset), type: 'PASSWORD_RESET', expiresAt: new Date(Date.now() + 3_600_000) } });
    const other = await h.post('/auth/verify-email', { token: reset });
    expect(other.status).toBe(400);
    expect(await other.json()).toMatchObject({ code: 'TOKEN_INVALID' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: accountId } })).isEmailVerified).toBe(false);
    expect((await h.db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: hashOtp(reset) } })).usedAt).toBeNull();
  });

  it.each([['sin token', {}], ['token vacío', { token: '' }], ['token numérico', { token: 123 }]])(
    'CA-2.3 %s → 422 VALIDATION_ERROR', async (_name, body) => {
      const response = await h.post('/auth/verify-email', body);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ field: 'token', message: expect.any(String) }] });
    });

  it('CA-2.5 el token reenviado se guarda como hash y verifica la cuenta', async () => {
    const { email, accountId, token: first } = await registered();
    const response = await h.post('/auth/verify-email/resend', { email: email.toUpperCase() });
    expect(response.status).toBe(200);
    const tokens = (await eventsOf(accountId)).filter((event) => event.event === 'account.email_verification_requested').map((event) => event.token!);
    expect(tokens).toHaveLength(2);
    const second = tokens.find((token) => token !== first)!;
    expect(second).toMatch(UUID_V4);
    expect(await h.db.oneTimeToken.count({ where: { tokenHash: hashOtp(second), type: 'EMAIL_VERIFICATION', usedAt: null } })).toBe(1);
    expect((await h.post('/auth/verify-email', { token: second })).status).toBe(200);
    expect((await h.db.account.findUniqueOrThrow({ where: { id: accountId } })).isEmailVerified).toBe(true);
  });

  it('CA-2.5 responde 200 con el mensaje acordado', async () => {
    const { email } = await registered();
    const response = await h.post('/auth/verify-email/resend', { email });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Si la dirección es válida, recibirás un nuevo email' });
  });

  it('CA-2.5 para un email que no existe o una cuenta inactiva no emite eventos ni crea tokens', async () => {
    const { email, accountId } = await registered();
    await h.db.account.update({ where: { id: accountId }, data: { isActive: false } });
    const events = (await h.events()).length;
    const tokens = await h.db.oneTimeToken.count();
    expect((await h.post('/auth/verify-email/resend', { email })).status).toBe(200);
    expect((await h.post('/auth/verify-email/resend', { email: newEmail() })).status).toBe(200);
    expect(await h.events()).toHaveLength(events);
    expect(await h.db.oneTimeToken.count()).toBe(tokens);
  });

  it('CA-2.5 email con formato inválido → 422 VALIDATION_ERROR', async () => {
    const response = await h.post('/auth/verify-email/resend', { email: 'no-es-email' });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ field: 'email', message: expect.any(String) }] });
  });

  it('ningún token en claro de los eventos aparece en la base: solo su SHA-256', async () => {
    const tokens = (await h.events()).map((event) => event.token).filter((token): token is string => Boolean(token));
    expect(tokens.length).toBeGreaterThan(0);
    const stored = await h.db.oneTimeToken.findMany();
    const dump = JSON.stringify([stored, await h.db.account.findMany()]);
    for (const token of tokens) expect(dump).not.toContain(token);
    for (const row of stored) expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    for (const token of tokens) expect(stored.some((row) => row.tokenHash === hashOtp(token))).toBe(true);
  });

  it('la OpenAPI declara pedido, respuesta y cada error de las tres rutas', () => {
    const expected: Record<string, string[]> = {
      '/auth/register': ['201', '409', '422', '429'],
      '/auth/verify-email': ['200', '400', '422', '429'],
      '/auth/verify-email/resend': ['200', '400', '422', '429'],
    };
    for (const [path, statuses] of Object.entries(expected)) {
      const operation = h.openapi.paths[path]?.post;
      const content = (operation?.requestBody as { content?: Record<string, { schema?: unknown }> } | undefined)?.content;
      expect(content?.['application/json']?.schema).toBeDefined();
      for (const status of statuses) {
        const response = operation?.responses[status] as { content?: Record<string, { schema?: unknown }> } | undefined;
        expect(response?.content?.['application/json']?.schema, `${path} ${status}`).toBeDefined();
      }
    }
  });
});
