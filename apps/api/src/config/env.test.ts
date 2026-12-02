import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env';

const valid = {
  DATABASE_URL: 'postgresql://user:password@localhost/db', REDIS_URL: 'redis://localhost:6379', CORS_ORIGINS: 'http://localhost:3000',
  JWT_SECRET: 'una-clave-de-ejemplo-de-al-menos-32-caracteres', JWT_ACCESS_TTL: '900', JWT_REFRESH_TTL: '30', JWT_ACCESS_TTL_SECONDS: '900', JWT_REFRESH_TTL_DAYS: '30',
  OTP_VERIFY_TTL_HOURS: '24', OTP_RESET_TTL_HOURS: '1', GOOGLE_CLIENT_ID: 'ejemplo.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'secreto-de-ejemplo', GOOGLE_CALLBACK_URL: 'http://localhost:4000/auth/google/callback',
  FRONTEND_URL: 'http://localhost:3000', LOGIN_FAIL_WINDOW_SECONDS: '900', LOGIN_FAIL_MAX: '6', LOGIN_FAIL_MAX_ATTEMPTS: '6', THROTTLE_REGISTER_LIMIT: '10', COOKIE_DOMAIN: '',
};

describe('configuration', () => {
  it('CA-9.3 identifies a missing DATABASE_URL', () => {
    expect(() => validateEnvironment({ ...valid, DATABASE_URL: undefined })).toThrow('DATABASE_URL');
  });

  it('uses the specified throttle defaults', () => {
    expect(validateEnvironment(valid)).toMatchObject({ API_PORT: 4000, THROTTLE_TTL: 60, THROTTLE_LIMIT: 100 });
  });

  it('requires every account setting and identifies the missing variable', () => {
    for (const key of Object.keys(valid).slice(3)) {
      expect(() => validateEnvironment({ ...valid, [key]: undefined })).toThrow(key);
    }
  });

  it('rejects invalid account settings and parses numeric values', () => {
    expect(validateEnvironment(valid)).toMatchObject({ JWT_ACCESS_TTL_SECONDS: 900, COOKIE_DOMAIN: '' });
    for (const [key, value] of Object.entries({ JWT_SECRET: 'short', JWT_REFRESH_TTL_DAYS: '0', OTP_RESET_TTL_HOURS: '1.5', GOOGLE_CLIENT_ID: '', GOOGLE_CALLBACK_URL: 'ftp://localhost', FRONTEND_URL: 'invalid' })) {
      expect(() => validateEnvironment({ ...valid, [key]: value })).toThrow(key);
    }
  });
  it('accepts the values of .env.example and documents every account setting there', () => {
    const example = parse(readFileSync(resolve(__dirname, '../../../../.env.example')));
    for (const key of Object.keys(valid).slice(3)) expect(example, key).toHaveProperty(key);
    expect(validateEnvironment(example)).toMatchObject({ JWT_ACCESS_TTL_SECONDS: 900, JWT_REFRESH_TTL_DAYS: 30, LOGIN_FAIL_WINDOW_SECONDS: 900, LOGIN_FAIL_MAX: 6, COOKIE_DOMAIN: '' });
  });

  it('parses every numeric account setting as a number', () => {
    expect(validateEnvironment(valid)).toMatchObject({
      JWT_ACCESS_TTL_SECONDS: 900, JWT_REFRESH_TTL_DAYS: 30, OTP_VERIFY_TTL_HOURS: 24, OTP_RESET_TTL_HOURS: 1,
      LOGIN_FAIL_WINDOW_SECONDS: 900, LOGIN_FAIL_MAX: 6, THROTTLE_REGISTER_LIMIT: 10,
    });
  });

  it('rejects empty, zero, negative, decimal and non numeric values in every numeric account setting', () => {
    const numeric = ['JWT_ACCESS_TTL', 'JWT_REFRESH_TTL', 'JWT_ACCESS_TTL_SECONDS', 'JWT_REFRESH_TTL_DAYS', 'OTP_VERIFY_TTL_HOURS', 'OTP_RESET_TTL_HOURS', 'LOGIN_FAIL_WINDOW_SECONDS', 'LOGIN_FAIL_MAX', 'LOGIN_FAIL_MAX_ATTEMPTS', 'THROTTLE_REGISTER_LIMIT'];
    for (const key of numeric) {
      for (const value of ['', '0', '-1', '1.5', 'abc']) {
        expect(() => validateEnvironment({ ...valid, [key]: value }), `${key}=${value}`).toThrow(key);
      }
    }
  });

  it('rejects conflicting equivalent account settings', () => {
    for (const key of ['JWT_ACCESS_TTL', 'JWT_REFRESH_TTL', 'LOGIN_FAIL_MAX_ATTEMPTS']) {
      expect(() => validateEnvironment({ ...valid, [key]: '2' })).toThrow(key);
    }
  });

  it('accepts a JWT_SECRET of exactly 32 characters and rejects one of 31', () => {
    expect(validateEnvironment({ ...valid, JWT_SECRET: 'a'.repeat(32) }).JWT_SECRET).toHaveLength(32);
    expect(() => validateEnvironment({ ...valid, JWT_SECRET: 'a'.repeat(31) })).toThrow('JWT_SECRET');
  });

  it('rejects empty Google credentials and URLs that are not HTTP', () => {
    for (const [key, value] of Object.entries({ GOOGLE_CLIENT_SECRET: '', GOOGLE_CALLBACK_URL: 'no-es-una-url', FRONTEND_URL: 'ftp://localhost' })) {
      expect(() => validateEnvironment({ ...valid, [key]: value })).toThrow(key);
    }
    expect(validateEnvironment({ ...valid, FRONTEND_URL: 'https://tienda.example.com', COOKIE_DOMAIN: '.example.com' })).toMatchObject({ COOKIE_DOMAIN: '.example.com' });
  });

  it('requires REDIS_URL and rejects one that is not a Redis URL', () => {
    for (const value of [undefined, '', 'http://localhost:6379', 'localhost:6379']) {
      expect(() => validateEnvironment({ ...valid, REDIS_URL: value }), String(value)).toThrow('REDIS_URL');
    }
    expect(validateEnvironment({ ...valid, REDIS_URL: 'rediss://usuario:clave@redis.example.com:6380/1' }).REDIS_URL).toMatch(/^rediss:/);
  });

  it('keeps the example values as placeholders that match the documented limits', () => {
    const example = parse(readFileSync(resolve(__dirname, '../../../../.env.example')));
    expect(example).toMatchObject({ JWT_ACCESS_TTL: '900', JWT_REFRESH_TTL: '30', LOGIN_FAIL_WINDOW_SECONDS: '900' });
    expect(example.JWT_SECRET).toContain('ejemplo');
    expect(example.GOOGLE_CLIENT_SECRET).toContain('ejemplo');
    expect(example.GOOGLE_CLIENT_ID).toContain('ejemplo');
  });

  it('reports every missing account setting in a single message', () => {
    const base = Object.fromEntries(Object.entries(valid).slice(0, 3));
    let message = '';
    try { validateEnvironment(base); } catch (error) { message = (error as Error).message; }
    expect(message).toMatch(/^Invalid environment: /);
    for (const key of Object.keys(valid).slice(3)) expect(message).toContain(key);
  });
});
