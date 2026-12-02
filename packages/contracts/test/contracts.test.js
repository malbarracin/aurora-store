import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ErrorSchema, MoneySchema, PaginatedSchema, PaginationSchema } from '../dist/index.js';
import { AddressSchema, LoginSchema, PreferencesSchema, ProfileSchema, RegisterSchema } from '../dist/accounts/index.js';

test('CA-1 account contracts validate fields and registration defaults', () => {
  const registration = { firstName: 'Ana', lastName: 'Paz', email: 'ANA@example.com', password: '12345678', acceptTerms: true };
  assert.equal(RegisterSchema.parse(registration).email, 'ana@example.com');
  assert.equal(RegisterSchema.parse(registration).newsletter, false);
  assert.equal(RegisterSchema.safeParse({ ...registration, acceptTerms: false }).success, false);
  assert.equal(RegisterSchema.safeParse({ ...registration, password: 'short' }).success, false);
  assert.equal(LoginSchema.safeParse({ email: 'bad', password: 'x' }).success, false);
  assert.equal(ProfileSchema.safeParse({}).success, false);
  assert.equal(AddressSchema.safeParse({}).success, false);
  assert.equal(PreferencesSchema.safeParse({ newsletter: false, defaultSize: null }).success, true);
});

test('standard errors require a correlation ID', () => {
  const value = { code: 'NOT_FOUND', message: 'x', correlationId: 'y' };
  assert.deepEqual(ErrorSchema.parse(value), value);
  const result = ErrorSchema.safeParse({ code: 'NOT_FOUND', message: 'x' });
  assert.equal(result.success, false);
  assert.match(result.error.issues[0].message, /expected string/i);
});

test('money uses integer minor units and an uppercase currency code', () => {
  assert.deepEqual(MoneySchema.parse({ amount: 1299900, currency: 'ARS' }), {
    amount: 1299900,
    currency: 'ARS',
  });
  assert.equal(MoneySchema.safeParse({ amount: 1.5, currency: 'ARS' }).success, false);
  const result = MoneySchema.safeParse({ amount: 1, currency: 'ars' });
  assert.equal(result.success, false);
  assert.match(result.error.issues[0].message, /ISO 4217/);
});

test('RN-7 rejects codes that are not ISO 4217 currencies', () => {
  for (const currency of ['ZZZ', 'BGN', 'usd', 'US', 'USD ']) {
    assert.equal(MoneySchema.safeParse({ amount: 1, currency }).success, false);
  }
  for (const currency of ['USD', 'EUR', 'JPY', 'XCG']) {
    assert.equal(MoneySchema.safeParse({ amount: 1, currency }).success, true);
  }
});

test('pagination validates metadata and each item', () => {
  assert.deepEqual(PaginationSchema.parse({ page: 1, pageSize: 20 }), { page: 1, pageSize: 20 });
  const schema = PaginatedSchema(z.string());
  assert.deepEqual(schema.parse({ data: ['a'], total: 1, page: 1, pageSize: 20 }), {
    data: ['a'], total: 1, page: 1, pageSize: 20,
  });
  assert.equal(schema.safeParse({ data: [1], total: 1, page: 1, pageSize: 20 }).success, false);
  assert.equal(PaginationSchema.safeParse({ page: 0, pageSize: 20 }).success, false);
});
