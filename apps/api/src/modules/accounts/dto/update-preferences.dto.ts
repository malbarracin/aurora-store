import { UpdatePreferencesSchema, type UpdatePreferencesDto } from '@aurora/contracts/accounts';
import { parseZod } from './parse';

export const parseUpdatePreferences = (input: unknown): UpdatePreferencesDto => parseZod(UpdatePreferencesSchema, input);
