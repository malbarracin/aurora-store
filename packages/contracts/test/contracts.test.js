import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { z } from 'zod';
import { ErrorSchema, MoneySchema, PaginatedSchema, PaginationSchema } from '../dist/index.js';
import * as catalog from '../dist/catalog/index.js';
import * as promotions from '../dist/promotions/index.js';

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

test('CA-TASK-29 #1 exports promotions Zod schemas via ./promotions', () => {
  assert.ok(pkg.exports['./promotions'], 'package.json exports must include ./promotions');
  for (const name of [
    'ProductPricingSchema',
    'CartPricingSchema',
    'CouponValidationSchema',
    'CampaignSchema',
    'FlashOfferSchema',
    'DiscountSchema',
    'CouponSchema',
    'InstallmentSchema',
    'CreateDiscountRequestSchema',
    'CreateCampaignRequestSchema',
    'CreateCouponRequestSchema',
    'CreateFlashOfferRequestSchema',
    'DecrementFlashStockRequestSchema',
    'DecrementFlashStockResponseSchema',
    'PricingPreviewQuerySchema',
    'DiscountImportStatusSchema',
  ]) {
    assert.equal(typeof promotions[name], 'object', `missing ${name}`);
  }
  const priced = promotions.ProductPricingSchema.parse({
    product_id: '55555555-5555-4555-8555-555555555555',
    variant_id: null,
    price_list: 100000,
    price_final: 80000,
    price_before: null,
    discount_pct: 20,
    ribbon: '20 % OFF',
    installments: [],
    flash: null,
    breakdown: [{ type: 'category_discount', label: 'Mujer 20%', discount_pct: 20, applied: true }],
  });
  assert.equal(priced.discount_pct, 20);
});

test('pricing cart request caps items, quantity, money and text fields', () => {
  const item = { product_id: '55555555-5555-4555-8555-555555555555', quantity: 1 };
  const parse = (body) => promotions.PricingCartRequestSchema.safeParse(body).success;
  assert.equal(parse({ items: [item], coupon_code: 'SAVE15', postal_code: 'C1001ABC' }), true);
  assert.equal(parse({ items: Array.from({ length: 101 }, () => item) }), false);
  assert.equal(parse({ items: [{ ...item, quantity: 1000 }] }), false);
  assert.equal(parse({ items: [{ ...item, price_list: 2_147_483_648 }] }), false);
  assert.equal(parse({ items: [item], coupon_code: 'X'.repeat(65) }), false);
  assert.equal(parse({ items: [item], postal_code: '1001; DROP' }), false);
});
