import { z } from 'zod';

export const PaginationSchema = z.object({
  page: z.int().positive(),
  pageSize: z.int().positive(),
});

export type Pagination = z.infer<typeof PaginationSchema>;

export const PaginatedSchema = <T extends z.ZodType>(item: T) =>
  PaginationSchema.extend({ data: z.array(item), total: z.int().nonnegative() });

export type Paginated<T> = Pagination & { data: T[]; total: number };
