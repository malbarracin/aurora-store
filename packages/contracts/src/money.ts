import { z } from 'zod';

export const MoneySchema = z.object({
  amount: z.int(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Expected a three-letter ISO 4217 currency code'),
});

export type Money = z.infer<typeof MoneySchema>;
