import { ErrorSchema, MoneySchema, PaginationSchema } from '@aurora/contracts';
import { AccountErrorCodes, RegisterSchema } from '@aurora/contracts/accounts';
import type { Error, Money, Pagination } from '@aurora/contracts';
import type { RegisterDto } from '@aurora/contracts/accounts';

const error: Error = ErrorSchema.parse({ code: 'NOT_FOUND', message: 'x', correlationId: 'y' });
const money: Money = MoneySchema.parse({ amount: 1299900, currency: 'ARS' });
const pagination: Pagination = PaginationSchema.parse({ page: 1, pageSize: 20 });
if (error.code !== 'NOT_FOUND' || money.currency !== 'ARS' || pagination.page !== 1) {
  throw new Error('CommonJS contract consumer returned unexpected values');
}

const registration: RegisterDto = RegisterSchema.parse({
  firstName: 'Ana',
  lastName: 'Paz',
  email: 'ANA@example.com',
  password: '12345678',
  acceptTerms: true,
});
if (
  registration.email !== 'ana@example.com' ||
  registration.newsletter !== false ||
  AccountErrorCodes.EMAIL_TAKEN !== 'EMAIL_TAKEN'
) {
  throw new Error('CommonJS consumer of the accounts entry returned unexpected values');
}
