import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ErrorSchema, MoneySchema, PaginatedSchema, PaginationSchema } from '../dist/index.js';
import { RegisterSchema, LoginSchema, CreateAddressSchema, UpdateAddressSchema, UpdatePreferencesSchema, UpdateProfileSchema, SessionClientSchema, GuestIdSchema } from '../dist/index.js';

test('account contracts normalize email and validate registration', () => {
  const input = { firstName: 'Ana', lastName: 'Pérez', email: 'ANA@EXAMPLE.COM', password: '12345678', acceptTerms: true };
  assert.equal(RegisterSchema.parse(input).email, 'ana@example.com');
  assert.equal(RegisterSchema.parse(input).newsletter, false);
  assert.equal(RegisterSchema.safeParse({ ...input, acceptTerms: false }).success, false);
  assert.equal(RegisterSchema.safeParse({ ...input, password: '1234567' }).success, false);
  assert.equal(LoginSchema.parse({ email: input.email, password: 'x' }).email, 'ana@example.com');
});

test('address and preference updates validate fields without applying defaults', () => {
  const address = { street: 'Calle', number: '12', city: 'Rosario', province: 'Santa Fe', postalCode: '2000' };
  assert.equal(CreateAddressSchema.parse(address).country, 'AR');
  assert.equal(CreateAddressSchema.safeParse({ ...address, postalCode: '200A' }).success, false);
  assert.deepEqual(UpdateAddressSchema.parse({}), {});
  assert.deepEqual(UpdatePreferencesSchema.parse({ defaultSize: null }), { defaultSize: null });
  assert.equal(UpdatePreferencesSchema.safeParse({ defaultSize: '47' }).success, false);
  assert.equal(UpdateProfileSchema.safeParse({ dni: '123x' }).success, false);
  assert.equal(UpdateProfileSchema.safeParse({ birthDate: '2024-02-30' }).success, false);
});

test('CA-14.2 and CA-14.3 define current client and guest identifiers', () => {
  assert.deepEqual(SessionClientSchema.parse({ id: 'id', email: 'a@example.com', isEmailVerified: true }), { id: 'id', email: 'a@example.com', isEmailVerified: true });
  assert.equal(GuestIdSchema.safeParse('550e8400-e29b-41d4-a716-446655440000').success, true);
  assert.equal(GuestIdSchema.safeParse('invalid').success, false);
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
