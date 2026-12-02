import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { RegisterDto } from '@aurora/contracts/accounts';
import { argon2id, hash } from 'argon2';
import type { Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';
import type { Environment } from '../../../config/env';
import { AccountsDatabase } from './accounts.database';
import { createOtp, hashOtp } from './otp';
import { isWeakPassword } from './password';

function error(status: number, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(AccountsDatabase) private readonly db: AccountsDatabase,
    @InjectQueue('accounts') private readonly queue: Queue,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
  ) {}

  private expiresAt(): Date {
    return new Date(Date.now() + this.config.get('OTP_VERIFY_TTL_HOURS', { infer: true }) * 3_600_000);
  }

  async register(input: RegisterDto, correlationId: string): Promise<{ message: string }> {
    if (isWeakPassword(input.password)) throw error(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    const passwordHash = await hash(input.password, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const otp = createOtp();
    let account: { id: string; email: string };
    try {
      account = await this.db.account.create({
        data: {
          firstName: input.firstName, lastName: input.lastName, email: input.email.toLowerCase(), passwordHash,
          acceptedTermsAt: new Date(), preference: { create: { newsletter: input.newsletter } },
          oneTimeTokens: { create: { tokenHash: otp.tokenHash, type: 'EMAIL_VERIFICATION', expiresAt: this.expiresAt() } },
        }, select: { id: true, email: true },
      });
    } catch (cause) {
      if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') throw error(409, 'EMAIL_TAKEN', 'El email ya está registrado');
      throw cause;
    }
    try {
      await this.queue.addBulk([
        { name: 'account.registered', data: { event: 'account.registered', accountId: account.id, correlationId } },
        { name: 'account.email_verification_requested', data: { event: 'account.email_verification_requested', accountId: account.id, email: account.email, token: otp.token, correlationId } },
      ]);
    } catch (cause) {
      this.logger.error({ accountId: account.id, correlationId, events: ['account.registered', 'account.email_verification_requested'], error: { name: cause instanceof Error ? cause.name : 'UnknownError' } }, 'Falló la publicación de eventos');
      throw cause;
    }
    this.logger.info({ accountId: account.id, correlationId }, 'Cuenta registrada');
    return { message: 'Verificá tu email para activar la cuenta' };
  }

  async verifyEmail(token: string, correlationId: string): Promise<{ message: string }> {
    const tokenHash = hashOtp(token);
    const now = new Date();
    const accountId = await this.db.$transaction(async (tx) => {
      const found = await tx.oneTimeToken.findUnique({ where: { tokenHash } });
      if (!found || found.type !== 'EMAIL_VERIFICATION') throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
      const result = await tx.oneTimeToken.updateMany({ where: { id: found.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (result.count !== 1) throw error(400, 'TOKEN_EXPIRED', 'El enlace venció o ya fue usado');
      await tx.account.update({ where: { id: found.accountId }, data: { isEmailVerified: true } });
      return found.accountId;
    });
    this.logger.info({ accountId, correlationId }, 'Email verificado');
    return { message: 'Email verificado' };
  }

  async resendVerification(email: string, correlationId: string): Promise<{ message: string }> {
    const account = await this.db.account.findUnique({ where: { email: email.toLowerCase() } });
    if (account?.isEmailVerified) throw error(400, 'EMAIL_ALREADY_VERIFIED', 'El email ya está verificado');
    if (account?.isActive) {
      const otp = createOtp();
      await this.db.oneTimeToken.create({ data: { accountId: account.id, tokenHash: otp.tokenHash, type: 'EMAIL_VERIFICATION', expiresAt: this.expiresAt() } });
      try {
        await this.queue.add('account.email_verification_requested', { event: 'account.email_verification_requested', accountId: account.id, email: account.email, token: otp.token, correlationId });
      } catch (cause) {
        this.logger.error({ accountId: account.id, correlationId, event: 'account.email_verification_requested', error: { name: cause instanceof Error ? cause.name : 'UnknownError' } }, 'Falló la publicación de eventos');
        throw cause;
      }
      this.logger.info({ accountId: account.id, correlationId }, 'Verificación solicitada');
    }
    return { message: 'Si la dirección es válida, recibirás un nuevo email' };
  }
}
