import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import * as accounts from '../dist/index.js';
import * as root from '../dist/index.js';
import * as accountsEntry from '../dist/accounts/index.js';
const { AccountErrorCodes, AddressSchema, PreferencesSchema, ProfileSchema } = accounts;
const { ErrorSchema, MoneySchema, PaginatedSchema, PaginationSchema, RegisterSchema, LoginSchema, CreateAddressSchema, UpdateAddressSchema, UpdatePreferencesSchema, UpdateProfileSchema, SessionClientSchema, GuestIdSchema } = accounts;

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

{
const registration = { firstName: 'Ana', lastName: 'Paz', email: 'ana@example.com', password: '12345678', acceptTerms: true };
const profile = { id: 'acc_1', firstName: 'Ana', lastName: 'Paz', email: 'ana@example.com', isEmailVerified: true, createdAt: '2026-12-02T10:00:00.000Z' };
const address = {
  id: 'adr_1', street: 'Av. Corrientes', number: '1234', city: 'CABA', province: 'Buenos Aires', postalCode: '1043',
  country: 'AR', isDefault: false, createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z',
};

test('account contracts are exported from the package root and from the accounts entry', () => {
  for (const name of ['RegisterSchema', 'LoginSchema', 'ProfileSchema', 'AddressSchema', 'PreferencesSchema', 'AccountErrorCodes']) {
    assert.ok(accountsEntry[name], `accounts entry exports ${name}`);
    assert.equal(root[name], accountsEntry[name], `package root re-exports ${name}`);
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
  for (const email of ['', 'ana', 'ana@', '@example.com', 'ana@example']) {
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


}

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

// --- Accounts: edge cases, errors and exported surface ---
const accepts = (schema, value) => schema.safeParse(value).success;
const without = (object, field) => Object.fromEntries(Object.entries(object).filter(([key]) => key !== field));
const registration = { firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', password: '12345678', acceptTerms: true };
const address = { street: 'Calle', number: '12', city: 'Rosario', province: 'Santa Fe', postalCode: '2000' };

test('every account schema is exported from the package entry point', () => {
  for (const name of [
    'RegisterSchema', 'LoginSchema', 'ResetPasswordSchema', 'UpdateProfileSchema', 'ChangePasswordSchema',
    'CreateAddressSchema', 'UpdateAddressSchema', 'UpdatePreferencesSchema', 'ProfileSchema', 'AddressSchema',
    'PreferencesSchema', 'SessionClientSchema', 'GuestIdSchema',
  ]) {
    assert.equal(typeof accounts[name]?.safeParse, 'function', `${name} is not exported`);
  }
  const codes = ['EMAIL_TAKEN', 'INVALID_CREDENTIALS', 'ACCOUNT_LOCKED', 'TOKEN_EXPIRED', 'TOKEN_INVALID', 'EMAIL_NOT_VERIFIED', 'EMAIL_ALREADY_VERIFIED', 'WEAK_PASSWORD', 'TERMS_REQUIRED', 'VALIDATION_ERROR', 'UNAUTHORIZED', 'RATE_LIMIT_EXCEEDED', 'NOT_FOUND'];
  assert.deepEqual(Object.keys(accounts.AccountErrorCodes).sort(), [...codes].sort());
  for (const code of codes) assert.equal(accounts.AccountErrorCodes[code], code);
});

test('registration enforces name length, email format and explicit terms', () => {
  assert.equal(RegisterSchema.parse({ ...registration, firstName: ' Ana ', email: ' ANA@EXAMPLE.COM ' }).email, 'ana@example.com');
  assert.equal(RegisterSchema.parse({ ...registration, firstName: ' Ana ' }).firstName, 'Ana');
  assert.equal(accepts(RegisterSchema, { ...registration, firstName: '   ' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, firstName: '' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, firstName: 'a'.repeat(60) }), true);
  assert.equal(accepts(RegisterSchema, { ...registration, lastName: 'a'.repeat(61) }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, email: 'not-an-email' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, newsletter: 'yes' }), false);
  assert.equal(accepts(RegisterSchema, without(registration, 'acceptTerms')), false);
  assert.equal(RegisterSchema.parse({ ...registration, newsletter: true }).newsletter, true);
});

test('registration drops fields a client must not set', () => {
  const parsed = RegisterSchema.parse({ ...registration, isEmailVerified: true, isActive: false, googleId: 'g' });
  assert.deepEqual(Object.keys(parsed).sort(), ['acceptTerms', 'email', 'firstName', 'lastName', 'newsletter', 'password']);
});

test('login requires both fields and does not apply the password policy', () => {
  assert.equal(accepts(LoginSchema, { email: 'ana@example.com', password: 'short' }), true);
  assert.equal(accepts(LoginSchema, { email: 'ana@example.com' }), false);
  assert.equal(accepts(LoginSchema, { password: '12345678' }), false);
  assert.equal(accepts(LoginSchema, { email: 'nope', password: '12345678' }), false);
});

test('reset and change password require a new password of at least 8 characters', () => {
  const { ResetPasswordSchema, ChangePasswordSchema } = accounts;
  assert.equal(accepts(ResetPasswordSchema, { token: 't', newPassword: '12345678' }), true);
  assert.equal(accepts(ResetPasswordSchema, { token: 't', newPassword: '1234567' }), false);
  assert.equal(accepts(ResetPasswordSchema, { token: '', newPassword: '12345678' }), false);
  assert.equal(accepts(ResetPasswordSchema, { newPassword: '12345678' }), false);
  assert.equal(accepts(ChangePasswordSchema, { currentPassword: 'old', newPassword: '12345678' }), true);
  assert.equal(accepts(ChangePasswordSchema, { currentPassword: 'old', newPassword: '1234567' }), false);
  assert.equal(accepts(ChangePasswordSchema, { newPassword: '12345678' }), false);
});

test('profile update validates DNI, E.164 phone and ignores email or verification flags', () => {
  assert.deepEqual(UpdateProfileSchema.parse({}), {});
  for (const [dni, expected] of [['123456', false], ['1234567', true], ['12345678', true], ['123456789', false]]) {
    assert.equal(accepts(UpdateProfileSchema, { dni }), expected, `dni ${dni}`);
  }
  assert.equal(accepts(UpdateProfileSchema, { phone: '+5493411234567' }), true);
  assert.equal(accepts(UpdateProfileSchema, { phone: '5493411234567' }), false);
  assert.equal(accepts(UpdateProfileSchema, { phone: '+1234567890123456' }), false);
  assert.equal(accepts(UpdateProfileSchema, { firstName: '' }), false);
  assert.deepEqual(UpdateProfileSchema.parse({ email: 'x@example.com', isEmailVerified: true }), {});
});

test('birth date accepts ages from 13 up to, but not including, 100', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2028-02-29T12:00:00Z') });
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2015-02-28' }), true);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2015-03-01' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '1928-03-01' }), true);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '1928-02-29' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2012-02-29' }), true);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2029-02-28' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '01/02/1990' }), false);
});

test('address creation enforces required fields, lengths, postal code and country', () => {
  assert.equal(CreateAddressSchema.parse({ ...address, street: ' Calle ' }).street, 'Calle');
  assert.equal(accepts(CreateAddressSchema, { ...address, street: '   ' }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, apartment: '   ' }), false);
  assert.deepEqual(CreateAddressSchema.parse(address), { ...address, country: 'AR', isDefault: false });
  for (const field of ['street', 'number', 'city', 'province', 'postalCode']) {
    assert.equal(accepts(CreateAddressSchema, without(address, field)), false, `${field} is required`);
  }
  assert.equal(accepts(CreateAddressSchema, { ...address, street: 'a'.repeat(120) }), true);
  assert.equal(accepts(CreateAddressSchema, { ...address, street: 'a'.repeat(121) }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, number: '1'.repeat(11) }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, floor: '' }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, floor: '1'.repeat(11) }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, apartment: 'a'.repeat(11) }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, label: '' }), false);
  assert.equal(accepts(CreateAddressSchema, { ...address, label: 'a'.repeat(61) }), false);
  for (const postalCode of ['200', '20000', '20 0', 'S2000']) {
    assert.equal(accepts(CreateAddressSchema, { ...address, postalCode }), false, `postalCode ${postalCode}`);
  }
  for (const country of ['ar', 'ARG', 'A', '']) {
    assert.equal(accepts(CreateAddressSchema, { ...address, country }), false, `country ${country}`);
  }
  assert.equal(CreateAddressSchema.parse({ ...address, country: 'UY', isDefault: true }).isDefault, true);
});

test('address update is fully optional but still validates what it receives', () => {
  assert.deepEqual(UpdateAddressSchema.parse({ isDefault: true }), { isDefault: true });
  assert.equal(accepts(UpdateAddressSchema, { postalCode: 'abcd' }), false);
  assert.equal(accepts(UpdateAddressSchema, { street: '' }), false);
});

test('address, profile and preferences responses require their generated fields', () => {
  const { AddressSchema, ProfileSchema, PreferencesSchema } = accounts;
  const now = new Date().toISOString();
  const stored = { ...address, id: 'a1', country: 'AR', isDefault: false, createdAt: now, updatedAt: now };
  assert.equal(accepts(AddressSchema, stored), true);
  for (const field of ['id', 'country', 'isDefault', 'createdAt', 'updatedAt']) {
    assert.equal(accepts(AddressSchema, without(stored, field)), false, `${field} is required`);
  }
  const profile = { id: 'c1', firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', isEmailVerified: false, createdAt: now };
  assert.deepEqual(ProfileSchema.parse({ ...profile, passwordHash: 'secret', googleId: 'g' }), profile);
  assert.equal(accepts(ProfileSchema, { ...profile, birthDate: '1990-02-01', dni: '12345678', phone: '+5493411234567' }), true);
  assert.equal(accepts(ProfileSchema, { ...profile, createdAt: 'yesterday' }), false);
  assert.equal(accepts(PreferencesSchema, { newsletter: true, defaultSize: null }), true);
  assert.equal(accepts(PreferencesSchema, { newsletter: true }), false);
  assert.equal(accepts(PreferencesSchema, { defaultSize: 'M' }), false);
});

test('account response schemas can generate JSON Schema', () => {
  for (const schema of [accounts.ProfileSchema, accounts.SessionClientSchema, accounts.AddressSchema]) {
    assert.equal(z.toJSONSchema(schema).type, 'object');
  }
});

test('preferences accept only the catalogue sizes or null', () => {
  const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', ...Array.from({ length: 11 }, (_, i) => String(36 + i))];
  for (const defaultSize of sizes) {
    assert.equal(accepts(UpdatePreferencesSchema, { defaultSize }), true, `size ${defaultSize}`);
  }
  for (const defaultSize of ['35', '47', 'xl', 'XXXL', '', 40]) {
    assert.equal(accepts(UpdatePreferencesSchema, { defaultSize }), false, `size ${defaultSize}`);
  }
  assert.deepEqual(UpdatePreferencesSchema.parse({}), {});
  assert.equal(accepts(UpdatePreferencesSchema, { newsletter: 'no' }), false);
});

test('every size a client can save is valid in the preferences response', () => {
  const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', ...Array.from({ length: 11 }, (_, i) => String(36 + i))];
  for (const defaultSize of [...sizes, null]) {
    const saved = UpdatePreferencesSchema.parse({ defaultSize });
    assert.equal(accepts(PreferencesSchema, { newsletter: false, ...saved }), true, `size ${defaultSize}`);
  }
});

test('CA-14.2 current client carries only id, email and verification state', () => {
  const parsed = SessionClientSchema.parse({ id: 'c1', email: 'ANA@example.com', isEmailVerified: false, sub: 'c1', iat: 1, exp: 2 });
  assert.deepEqual(parsed, { id: 'c1', email: 'ana@example.com', isEmailVerified: false });
  assert.equal(accepts(SessionClientSchema, { id: 'c1', email: 'ana@example.com' }), false);
  assert.equal(accepts(SessionClientSchema, { email: 'ana@example.com', isEmailVerified: true }), false);
});

test('CA-14.3 guest identifier is a version 4 UUID', () => {
  assert.equal(accepts(GuestIdSchema, crypto.randomUUID()), true);
  assert.equal(accepts(GuestIdSchema, '550e8400-e29b-11d4-a716-446655440000'), false);
  assert.equal(accepts(GuestIdSchema, ''), false);
  assert.equal(accepts(GuestIdSchema, 42), false);
});

test('text normalization trims names and addresses but never passwords', () => {
  const { ResetPasswordSchema, ChangePasswordSchema } = accounts;
  assert.equal(RegisterSchema.parse({ ...registration, password: '  pass  1 ' }).password, '  pass  1 ');
  assert.equal(LoginSchema.parse({ email: '\tANA@Example.com\n', password: ' x ' }).email, 'ana@example.com');
  assert.equal(LoginSchema.parse({ email: 'ana@example.com', password: ' x ' }).password, ' x ');
  assert.equal(ResetPasswordSchema.parse({ token: 't', newPassword: ' 1234567' }).newPassword, ' 1234567');
  assert.equal(ChangePasswordSchema.parse({ currentPassword: ' old ', newPassword: '12345678' }).currentPassword, ' old ');
  assert.equal(accepts(RegisterSchema, { ...registration, email: '   ' }), false);
  assert.equal(accepts(RegisterSchema, { ...registration, email: 'ana @example.com' }), false);
  // The length limit applies to the trimmed value.
  assert.equal(RegisterSchema.parse({ ...registration, lastName: ` ${'a'.repeat(60)} ` }).lastName.length, 60);
  assert.equal(accepts(RegisterSchema, { ...registration, lastName: '\t\n ' }), false);
  assert.equal(accepts(UpdateProfileSchema, { firstName: '  ' }), false);
  assert.equal(UpdateProfileSchema.parse({ lastName: ' Pérez ' }).lastName, 'Pérez');
  for (const field of ['street', 'number', 'city', 'province', 'label', 'floor', 'apartment']) {
    assert.equal(accepts(CreateAddressSchema, { ...address, [field]: '  ' }), false, `${field} blank on create`);
    assert.equal(accepts(UpdateAddressSchema, { [field]: '  ' }), false, `${field} blank on update`);
  }
  assert.equal(UpdateAddressSchema.parse({ city: ' Rosario ' }).city, 'Rosario');
  assert.equal(accepts(CreateAddressSchema, { ...address, postalCode: ' 2000 ' }), false);
});

test('birth date limits hold on an ordinary day and on the birthday itself', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T12:00:00Z') });
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2013-12-02' }), true);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2013-12-03' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '1926-12-03' }), true);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '1926-12-02' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2026-12-03' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2013-13-01' }), false);
  assert.equal(accepts(UpdateProfileSchema, { birthDate: '2013-12-02T00:00:00Z' }), false);
});
