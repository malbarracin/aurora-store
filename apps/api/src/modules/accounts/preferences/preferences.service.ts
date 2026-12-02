import { HttpException, Inject, Injectable } from '@nestjs/common';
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
    return this.update(accountId, {});
  }

  async update(accountId: string, data: UpdatePreferencesDto): Promise<PreferencesDto> {
    const row = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { isActive: true } });
      if (!account?.isActive) throw new HttpException({ code: 'UNAUTHORIZED', message: 'Sesión no válida' }, 401);
      return tx.preference.upsert({
        where: { accountId },
        update: { ...data },
        create: { accountId, newsletter: data.newsletter ?? false, defaultSize: data.defaultSize ?? null },
      });
    });
    return toDto(row);
  }
}
