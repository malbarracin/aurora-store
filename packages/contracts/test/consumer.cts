import { ErrorSchema, MoneySchema, PaginationSchema } from '@aurora/contracts';
import type { Error, Money, Pagination } from '@aurora/contracts';

const error: Error = ErrorSchema.parse({ code: 'NOT_FOUND', message: 'x', correlationId: 'y' });
const money: Money = MoneySchema.parse({ amount: 1299900, currency: 'ARS' });
const pagination: Pagination = PaginationSchema.parse({ page: 1, pageSize: 20 });
if (error.code !== 'NOT_FOUND' || money.currency !== 'ARS' || pagination.page !== 1) {
  throw new Error('CommonJS contract consumer returned unexpected values');
}
