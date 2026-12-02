import { Inject, Injectable } from '@nestjs/common';
import type { PreferencesDto, UpdatePreferencesDto } from '@aurora/contracts/accounts';
import { AccountsDatabase } from '../auth/accounts.database';

const toDto = (row: { newsletter: boolean; defaultSize: string | null }): PreferencesDto => ({
  newsletter: row.newsletter,
  defaultSize: row.defaultSize,
});

@Injectable()
export class PreferencesService {
  constructor(@Inject(AccountsDatabase) private readonly db: AccountsDatabase) {}

  async get(accountId: string): Promise<PreferencesDto> {
    const row = await this.db.preference.upsert({ where: { accountId }, update: {}, create: { accountId } });
    return toDto(row);
  }

  async update(accountId: string, data: UpdatePreferencesDto): Promise<PreferencesDto> {
    const row = await this.db.preference.upsert({
      where: { accountId },
      update: { ...data },
      create: { accountId, newsletter: data.newsletter ?? false, defaultSize: data.defaultSize ?? null },
    });
    return toDto(row);
  }
}
