import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { AddressDto, CreateAddressDto, UpdateAddressDto } from '@aurora/contracts/accounts';
import type { Address } from '@prisma/client';
import { AccountsDatabase } from '../auth/accounts.database';

const notFound = () => new HttpException({ code: 'NOT_FOUND', message: 'La dirección no existe' }, 404);

const toDto = (row: Address): AddressDto => ({
  id: row.id,
  label: row.label ?? undefined,
  street: row.street,
  number: row.number,
  floor: row.floor ?? undefined,
  apartment: row.apartment ?? undefined,
  city: row.city,
  province: row.province,
  postalCode: row.postalCode,
  country: row.country,
  isDefault: row.isDefault,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

@Injectable()
export class AddressesService {
  constructor(@Inject(AccountsDatabase) private readonly db: AccountsDatabase) {}

  async list(accountId: string): Promise<AddressDto[]> {
    const rows = await this.db.address.findMany({ where: { accountId }, orderBy: { createdAt: 'asc' } });
    return rows.map(toDto);
  }

  async create(accountId: string, data: CreateAddressDto): Promise<AddressDto> {
    const row = await this.db.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
        await tx.address.updateMany({ where: { accountId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.address.create({ data: { ...data, accountId } });
    });
    return toDto(row);
  }

  async update(accountId: string, id: string, data: UpdateAddressDto): Promise<AddressDto> {
    const row = await this.db.$transaction(async (tx) => {
      if (data.isDefault === true) {
        await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
      }
      const owned = await tx.address.findFirst({ where: { id, accountId }, select: { id: true } });
      if (!owned) throw notFound();
      if (data.isDefault === true) {
        await tx.address.updateMany({ where: { accountId, id: { not: id }, isDefault: true }, data: { isDefault: false } });
      }
      return tx.address.update({ where: { id }, data });
    });
    return toDto(row);
  }

  async remove(accountId: string, id: string): Promise<{ message: string }> {
    const deleted = await this.db.address.deleteMany({ where: { id, accountId } });
    if (deleted.count === 0) throw notFound();
    return { message: 'Dirección eliminada' };
  }
}
