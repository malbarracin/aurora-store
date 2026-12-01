import { ErrorSchema, MoneySchema, PaginationSchema, PaginatedSchema } from '@aurora/contracts';
import type { Error, Money, Paginated, Pagination } from '@aurora/contracts';
import { z } from 'zod';

const error: Error = ErrorSchema.parse({ code: 'NOT_FOUND', message: 'x', correlationId: 'y' });
const money: Money = MoneySchema.parse({ amount: 1299900, currency: 'ARS' });
const pagination: Pagination = PaginationSchema.parse({ page: 1, pageSize: 20 });
const page: Paginated<string> = PaginatedSchema(z.string()).parse({
  data: ['x'], total: 1, ...pagination,
});
void [error, money, page];
