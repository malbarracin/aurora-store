import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.url().refine((value) => /^postgres(?:ql)?:/.test(value), 'Must be a PostgreSQL URL'),
  REDIS_URL: z.url().refine((value) => /^rediss?:/.test(value), 'Must be a Redis URL'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().min(1),
  THROTTLE_TTL: z.coerce.number().int().positive().default(60),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  JWT_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.coerce.number().int().positive(),
  JWT_REFRESH_TTL: z.coerce.number().int().positive(),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive(),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive(),
  OTP_VERIFY_TTL_HOURS: z.coerce.number().int().positive(),
  OTP_RESET_TTL_HOURS: z.coerce.number().int().positive(),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_CALLBACK_URL: z.url().refine((value) => /^https?:/.test(value), 'Must be an HTTP URL'),
  FRONTEND_URL: z.url().refine((value) => /^https?:/.test(value), 'Must be an HTTP URL'),
  LOGIN_FAIL_WINDOW_SECONDS: z.coerce.number().int().positive(),
  LOGIN_FAIL_MAX: z.coerce.number().int().positive(),
  LOGIN_FAIL_MAX_ATTEMPTS: z.coerce.number().int().positive(),
  THROTTLE_REGISTER_LIMIT: z.coerce.number().int().positive(),
  COOKIE_DOMAIN: z.string(),
}).superRefine((env, ctx) => {
  for (const [key, value, expected] of [
    ['JWT_ACCESS_TTL', env.JWT_ACCESS_TTL, env.JWT_ACCESS_TTL_SECONDS],
    ['JWT_REFRESH_TTL', env.JWT_REFRESH_TTL, env.JWT_REFRESH_TTL_DAYS],
    ['LOGIN_FAIL_MAX_ATTEMPTS', env.LOGIN_FAIL_MAX_ATTEMPTS, env.LOGIN_FAIL_MAX],
  ] as const) {
    if (value !== expected) ctx.addIssue({ code: 'custom', path: [key], message: 'Must match the corresponding existing setting' });
  }
});

export type Environment = z.infer<typeof schema>;

export function validateEnvironment(input: Record<string, unknown>): Environment {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid environment: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return result.data;
}
