import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env';

const valid = {
  DATABASE_URL: 'postgresql://user:password@localhost/db', REDIS_URL: 'redis://localhost:6379', CORS_ORIGINS: 'http://localhost:3000',
  JWT_SECRET: 'una-clave-de-ejemplo-de-al-menos-32-caracteres', JWT_ACCESS_TTL_SECONDS: '900', JWT_REFRESH_TTL_DAYS: '30',
  OTP_VERIFY_TTL_HOURS: '24', OTP_RESET_TTL_HOURS: '1', GOOGLE_CLIENT_ID: 'ejemplo.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'secreto-de-ejemplo', GOOGLE_CALLBACK_URL: 'http://localhost:4000/auth/google/callback',
  FRONTEND_URL: 'http://localhost:3000', LOGIN_FAIL_WINDOW_SECONDS: '900', LOGIN_FAIL_MAX: '5', THROTTLE_REGISTER_LIMIT: '10', COOKIE_DOMAIN: '',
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
});
