import { z } from 'zod';

const booleanFromEnv = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((value) => value === true || value === 'true' || value === '1');

const schema = z.object({
  DATABASE_URL: z.url().refine((value) => /^postgres(?:ql)?:/.test(value), 'Must be a PostgreSQL URL'),
  REDIS_URL: z.url().refine((value) => /^rediss?:/.test(value), 'Must be a Redis URL'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().min(1),
  THROTTLE_TTL: z.coerce.number().int().positive().default(60),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  MEILISEARCH_HOST: z.url(),
  MEILISEARCH_API_KEY: z.string().min(1),
  INTERNAL_API_SECRET: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(1),
  /** Vacío = E4 no disponible; price_final queda null. */
  E4_API_URL: z.union([z.url(), z.literal('')]).default(''),
  HOME_FEATURED_MAX: z.coerce.number().int().positive().default(12),
  HOME_BEST_SELLERS_MAX: z.coerce.number().int().positive().default(8),
  PROMOTIONS_FREE_SHIPPING_THRESHOLD: z.coerce.number().int().nonnegative().default(5000000),
  PROMOTIONS_SHIPPING_AMOUNT: z.coerce.number().int().nonnegative().default(150000),
  PROMOTIONS_CACHE_TTL_PRODUCT: z.coerce.number().int().positive().default(60),
  PROMOTIONS_CACHE_TTL_CAMPAIGN: z.coerce.number().int().positive().default(30),
  PROMOTIONS_CACHE_TTL_FLASH: z.coerce.number().int().positive().default(10),
  MINIO_ENDPOINT: z.string().min(1).default('localhost'),
  MINIO_PORT: z.coerce.number().int().min(1).max(65535).default(9000),
  MINIO_USE_SSL: booleanFromEnv.default(false),
  MINIO_ACCESS_KEY: z.string().min(1).default('minioadmin'),
  MINIO_SECRET_KEY: z.string().min(1).default('minioadmin'),
  MINIO_CATALOG_BUCKET: z.string().min(1).default('catalog'),
});

export type Environment = z.infer<typeof schema>;

export function validateEnvironment(input: Record<string, unknown>): Environment {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid environment: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return result.data;
}
