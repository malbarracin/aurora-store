import { describe, expect, it } from 'vitest';
import { createOtp, hashOtp } from './otp';

describe('one-time tokens', () => {
  it('generates a UUID v4 and stores its SHA-256 digest separately', () => {
    const { token, tokenHash } = createOtp();
    expect(token).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).toBe(hashOtp(token));
    expect(tokenHash).not.toContain(token);
  });
});
