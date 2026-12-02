import { UpdateAddressSchema, type UpdateAddressDto } from '@aurora/contracts/accounts';
import { parseZod } from './parse';

export const parseUpdateAddress = (input: unknown): UpdateAddressDto => parseZod(UpdateAddressSchema, input);
