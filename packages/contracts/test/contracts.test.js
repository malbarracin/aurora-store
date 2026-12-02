import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { z } from 'zod';
import { ErrorSchema, MoneySchema, PaginatedSchema, PaginationSchema } from '../dist/index.js';
import * as catalog from '../dist/catalog/index.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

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

test('CA-TASK-3 #3 publishes catalog types via ./catalog export', () => {
  assert.ok(pkg.exports['./catalog'], 'package.json exports must include ./catalog');
  assert.equal(typeof catalog, 'object');
  assert.deepEqual(Object.keys(catalog).sort(), []);
});
