import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';

export type AccountRole = 'admin' | 'customer' | 'guest';

export const Roles = (...roles: AccountRole[]) => SetMetadata(ROLES_KEY, roles);
