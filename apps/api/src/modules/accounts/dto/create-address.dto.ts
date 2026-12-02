import { CreateAddressSchema, type CreateAddressDto } from '@aurora/contracts/accounts';
import { parseZod } from './parse';

export const parseCreateAddress = (input: unknown): CreateAddressDto => parseZod(CreateAddressSchema, input);
