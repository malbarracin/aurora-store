import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ErrorSchema, MoneySchema, PaginatedSchema, PaginationSchema } from '../dist/index.js';
import * as root from '../dist/index.js';
import * as accounts from '../dist/accounts/index.js';
import { AccountErrorCodes, AddressSchema, LoginSchema, PreferencesSchema, ProfileSchema, RegisterSchema } from '../dist/accounts/index.js';

const registration = { firstName: 'Ana', lastName: 'Paz', email: 'ana@example.com', password: '12345678', acceptTerms: true };
const profile = { id: 'acc_1', firstName: 'Ana', lastName: 'Paz', email: 'ana@example.com', isEmailVerified: true, createdAt: '2026-12-02T10:00:00.000Z' };
const address = {
  id: 'adr_1', street: 'Av. Corrientes', number: '1234', city: 'CABA', province: 'Buenos Aires', postalCode: '1043',
  country: 'AR', isDefault: false, createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z',
};
const accepts = (schema, value) => schema.safeParse(value).success;
const without = (value, field) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== field));

test('account contracts are exported from the package root and from the accounts entry', () => {
  for (const name of ['RegisterSchema', 'LoginSchema', 'ProfileSchema', 'AddressSchema', 'PreferencesSchema', 'AccountErrorCodes']) {
    assert.ok(accounts[name], `accounts entry exports ${name}`);
    assert.equal(root[name], accounts[name], `package root re-exports ${name}`);
  }
});

test('registration limits names to 1-60 characters and passwords to 8 or more', () => {
  assert.equal(accepts(RegisterSchema, { ...registration, firstName: 'a'.repeat(60) }), true);
  assert.equal(accepts(RegisterSchema, { ...registration, firstName: 'a'.repeat(61) }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, firstName: '' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, lastName: 'a'.repeat(61) }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, lastName: '' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, password: '1234567' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, password: '12345678' }), true);
});

test('registration requires the terms to be accepted with a literal true', () => {
  assert.equal(accepts(RegisterSchema, without(registration, 'acceptTerms')), false);
  for (const acceptTerms of [false, 'true', 1, null]) {
    assert.equal(accepts(RegisterSchema, { ...registration, acceptTerms }), false);
  }
});

test('registration rejects invalid emails and keeps an explicit newsletter choice', () => {
  for (const email of ['', 'ana', 'ana@', '@example.com', 'ana@example', ' ana@example.com ']) {
    assert.equal(accepts(RegisterSchema, { ...registration, email }), false, `email "${email}"`);
  }
  assert.equal(RegisterSchema.parse({ ...registration, newsletter: true }).newsletter, true);
  assert.equal(accepts(RegisterSchema, { ...registration, newsletter: 'yes' }), false);
});

test('login normalizes the email to lowercase and requires both fields', () => {
  assert.equal(LoginSchema.parse({ email: 'ANA@Example.COM', password: 'x' }).email, 'ana@example.com');
  assert.equal(accepts(LoginSchema, { email: 'ana@example.com' }), false);
  assert.equal(accepts(LoginSchema, { password: 'x' }), false);
});

test('profile accepts the minimal and the full shape and validates dates and lengths', () => {
  assert.equal(accepts(ProfileSchema, profile), true);
  assert.equal(accepts(ProfileSchema, { ...profile, dni: '12345678', phone: '+54 11 5555-5555', birthDate: '1990-05-17' }), true);
  assert.equal(accepts(ProfileSchema, { ...profile, birthDate: '17/05/1990' }), false);
  assert.equal(accepts(ProfileSchema, { ...profile, birthDate: '1990-05-17T00:00:00Z' }), false);
  assert.equal(accepts(ProfileSchema, { ...profile, birthDate: '1990-02-30' }), false);
  assert.equal(accepts(ProfileSchema, { ...profile, createdAt: 'yesterday' }), false);
  assert.equal(accepts(ProfileSchema, { ...profile, dni: '123456789' }), false);
  assert.equal(accepts(ProfileSchema, { ...profile, phone: '1'.repeat(21) }), false);
  assert.equal(accepts(ProfileSchema, { ...profile, isEmailVerified: 'yes' }), false);
  assert.equal(accepts(ProfileSchema, without(profile, 'email')), false);
});

test('address requires a 4-digit postal code and an uppercase 2-letter country', () => {
  assert.equal(accepts(AddressSchema, address), true);
  assert.equal(accepts(AddressSchema, { ...address, label: 'Casa', floor: '3', apartment: 'B' }), true);
  for (const postalCode of ['104', '10430', 'C104', '', ' 1043']) {
    assert.equal(accepts(AddressSchema, { ...address, postalCode }), false, `postalCode "${postalCode}"`);
  }
  for (const country of ['ar', 'ARG', 'A', '']) {
    assert.equal(accepts(AddressSchema, { ...address, country }), false, `country "${country}"`);
  }
});

test('address enforces the same length limits as the database columns', () => {
  const tooLong = { label: 61, street: 121, number: 11, floor: 11, apartment: 11, city: 61, province: 61 };
  for (const [field, length] of Object.entries(tooLong)) {
    assert.equal(accepts(AddressSchema, { ...address, [field]: 'a'.repeat(length) }), false, `${field} with ${length} chars`);
    assert.equal(accepts(AddressSchema, { ...address, [field]: 'a'.repeat(length - 1) }), true, `${field} with ${length - 1} chars`);
  }
  for (const field of ['street', 'number', 'city', 'province']) {
    assert.equal(accepts(AddressSchema, { ...address, [field]: '' }), false, `empty ${field}`);
    assert.equal(accepts(AddressSchema, without(address, field)), false, `missing ${field}`);
  }
});

test('preferences need both fields; defaultSize is a short string or null', () => {
  assert.equal(accepts(PreferencesSchema, { newsletter: true, defaultSize: 'M' }), true);
  assert.equal(accepts(PreferencesSchema, { newsletter: true, defaultSize: 'a'.repeat(10) }), true);
  assert.equal(accepts(PreferencesSchema, { newsletter: true, defaultSize: 'a'.repeat(11) }), false);
  assert.equal(accepts(PreferencesSchema, { newsletter: true }), false);
  assert.equal(accepts(PreferencesSchema, { defaultSize: null }), false);
  assert.equal(accepts(PreferencesSchema, { newsletter: 'no', defaultSize: null }), false);
});

test('account error codes cover every code of the API contract, each equal to its key', () => {
  const required = [
    'EMAIL_TAKEN', 'WEAK_PASSWORD', 'TERMS_REQUIRED', 'VALIDATION_ERROR', 'TOKEN_EXPIRED', 'TOKEN_INVALID',
    'EMAIL_ALREADY_VERIFIED', 'INVALID_CREDENTIALS', 'EMAIL_NOT_VERIFIED', 'ACCOUNT_LOCKED', 'UNAUTHORIZED', 'RATE_LIMIT_EXCEEDED',
  ];
  for (const code of required) assert.equal(AccountErrorCodes[code], code);
  for (const [key, value] of Object.entries(AccountErrorCodes)) assert.equal(value, key);
});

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
