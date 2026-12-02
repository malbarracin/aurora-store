import { HttpException, Inject, Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { argon2id, hash, verify } from 'argon2';
import { PinoLogger } from 'nestjs-pino';
import type { ChangePasswordDto, ChangeEmailDto, ProfileDto, UpdateProfileDto } from '@aurora/contracts/accounts';
import type { Environment } from '../../../config/env';
import { AccountsDatabase } from '../auth/accounts.database';
import { createOtp, pendingCredentialTokens } from '../auth/otp';
import { isWeakPassword } from '../auth/password';

function error(status: number, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

@Injectable()
export class MeService {
  constructor(
    @Inject(AccountsDatabase) private readonly db: AccountsDatabase,
    @InjectQueue('accounts') private readonly queue: Queue,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
  ) {}

  private profile(account: { id: string; firstName: string | null; lastName: string | null; email: string | null; isEmailVerified: boolean; isActive: boolean; dni: string | null; phone: string | null; birthDate: Date | null; createdAt: Date }): ProfileDto {
    if (!account.isActive) throw error(401, 'UNAUTHORIZED', 'Sesión no válida');
    return {
      id: account.id,
      firstName: account.firstName ?? '',
      lastName: account.lastName ?? '',
      email: account.email ?? '',
      isEmailVerified: account.isEmailVerified,
      createdAt: account.createdAt.toISOString(),
      ...(account.dni ? { dni: account.dni } : {}),
      ...(account.phone ? { phone: account.phone } : {}),
      ...(account.birthDate ? { birthDate: account.birthDate.toISOString().slice(0, 10) } : {}),
    };
  }

  async get(accountId: string): Promise<ProfileDto> {
    const account = await this.db.account.findUnique({ where: { id: accountId } });
    if (!account || !account.isActive) throw error(401, 'UNAUTHORIZED', 'Sesión no válida');
    return this.profile(account);
  }

  async update(accountId: string, input: UpdateProfileDto): Promise<ProfileDto> {
    return this.db.$transaction(async (tx) => {
      const current = await tx.account.findUnique({ where: { id: accountId } });
      if (!current?.isActive) throw error(401, 'UNAUTHORIZED', 'Sesión no válida');
      const account = await tx.account.update({
        where: { id: accountId },
        data: {
          ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
          ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
          ...(input.dni !== undefined ? { dni: input.dni } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.birthDate !== undefined ? { birthDate: new Date(`${input.birthDate}T00:00:00.000Z`) } : {}),
        },
      });
      return this.profile(account);
    });
  }

  async changePassword(accountId: string, sessionId: string, input: ChangePasswordDto, correlationId: string): Promise<{ ok: true }> {
    if (isWeakPassword(input.newPassword)) throw error(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    const account = await this.db.account.findUnique({ where: { id: accountId } });
    const valid = account?.isActive && account.passwordHash ? await verify(account.passwordHash, input.currentPassword).catch(() => false) : false;
    if (!valid) throw error(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
    const passwordHash = await hash(input.newPassword, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    await this.db.$transaction(async (tx) => {
      const now = new Date();
      await tx.account.update({ where: { id: accountId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({ where: { accountId, revokedAt: null, NOT: { sessionId } }, data: { revokedAt: now } });
      await tx.oneTimeToken.updateMany({ where: pendingCredentialTokens(accountId), data: { usedAt: now } });
    });
    this.logger.info({ accountId, sessionId, correlationId }, 'Contraseña cambiada');
    return { ok: true };
  }

  async changeEmail(accountId: string, input: ChangeEmailDto, correlationId: string): Promise<{ message: string }> {
    const newEmail = input.newEmail;
    const account = await this.db.account.findUnique({ where: { id: accountId } });
    if (!account?.isActive) throw error(401, 'UNAUTHORIZED', 'Sesión no válida');
    const existing = await this.db.account.findUnique({ where: { email: newEmail } });
    if (existing && existing.id !== accountId) throw error(409, 'EMAIL_TAKEN', 'El email ya está registrado');
    const otp = createOtp();
    await this.db.oneTimeToken.create({ data: { accountId, tokenHash: otp.tokenHash, type: 'EMAIL_CHANGE', newEmail, expiresAt: new Date(Date.now() + this.config.get('OTP_VERIFY_TTL_HOURS', { infer: true }) * 3_600_000) } });
    await this.queue.add('account.email_verification_requested', { event: 'account.email_verification_requested', accountId, email: newEmail, token: otp.token, correlationId });
    this.logger.info({ accountId, correlationId }, 'Cambio de email solicitado');
    return { message: 'Verificá el nuevo email para confirmar el cambio' };
  }

  async delete(accountId: string, correlationId: string): Promise<{ ok: true }> {
    await this.db.$transaction(async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account?.isActive) throw error(401, 'UNAUTHORIZED', 'Sesión no válida');
      await tx.account.update({ where: { id: accountId }, data: { firstName: null, lastName: null, email: null, passwordHash: null, phone: null, dni: null, birthDate: null, googleId: null, isActive: false } });
      await tx.address.deleteMany({ where: { accountId } });
      await tx.preference.deleteMany({ where: { accountId } });
      const now = new Date();
      await tx.refreshToken.updateMany({ where: { accountId, revokedAt: null }, data: { revokedAt: now } });
      await tx.oneTimeToken.updateMany({ where: { accountId, usedAt: null }, data: { usedAt: now } });
    });
    this.logger.info({ accountId, correlationId }, 'Cuenta anonimizada');
    return { ok: true };
  }
}
