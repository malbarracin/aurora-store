import { createHash, randomBytes } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { RegisterSchema, ResendVerificationSchema, VerifyEmailSchema, type RegisterDto } from '@aurora/contracts/accounts';
import { zxcvbn, zxcvbnOptions } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as argon2 from 'argon2';
import { Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import type { Environment } from '../../config/env';

zxcvbnOptions.setOptions({ dictionary: common.dictionary, graphs: common.adjacencyGraphs });
type AccountEvent = { event: string; accountId: string; correlationId: string; email?: string; token?: string };
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const failure = (status: number, code: string, message: string, details?: unknown) => new HttpException({ code, message, ...(details === undefined ? {} : { details }) }, status);

@Injectable()
export class AccountsDatabase extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    super({ adapter: new PrismaPg({ connectionString: config.get('DATABASE_URL', { infer: true }) }) });
  }
  async onModuleDestroy() { await this.$disconnect(); }
}

@Injectable()
export class AccountsService {
  constructor(
    @Inject(AccountsDatabase) private readonly db: AccountsDatabase,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @InjectQueue('accounts') private readonly queue: Queue<AccountEvent>,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
  ) {}

  private parse<T>(schema: z.ZodType<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) throw failure(422, 'VALIDATION_ERROR', 'Revisá los campos ingresados', result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })));
    return result.data;
  }

  private verificationToken() {
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + this.config.get('OTP_VERIFY_TTL_HOURS', { infer: true }) * 3_600_000);
    return { token, tokenHash: digest(token), expiresAt };
  }

  private async publish(event: AccountEvent) {
    try {
      await this.queue.add(event.event, event);
    } catch (error) {
      this.logger.error({ accountId: event.accountId, correlationId: event.correlationId, event: event.event }, 'Falló la publicación del evento de cuenta');
      throw error;
    }
  }

  async register(body: unknown, correlationId: string) {
    const parsed = RegisterSchema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues;
      const other = issues.filter((issue) => (issue.path[0] !== 'password' && issue.path[0] !== 'acceptTerms') || (issue.path[0] === 'password' && issue.code === 'invalid_type'));
      if (other.length) throw failure(422, 'VALIDATION_ERROR', 'Revisá los campos ingresados', issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })));
      if (issues.some((issue) => issue.path[0] === 'acceptTerms')) throw failure(422, 'TERMS_REQUIRED', 'Aceptá los términos y condiciones');
      throw failure(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    }
    const data: RegisterDto = parsed.data;
    if (zxcvbn(data.password.toLowerCase()).score < 2) throw failure(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    const passwordHash = await argon2.hash(data.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const otp = this.verificationToken();
    let account;
    try {
      account = await this.db.account.create({ data: { firstName: data.firstName, lastName: data.lastName, email: data.email, passwordHash, acceptedTermsAt: new Date(), preference: { create: { newsletter: data.newsletter } }, oneTimeTokens: { create: { tokenHash: otp.tokenHash, expiresAt: otp.expiresAt, type: 'EMAIL_VERIFICATION' } } } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw failure(409, 'EMAIL_TAKEN', 'El email ya está registrado');
      throw error;
    }
    await this.publish({ event: 'account.registered', accountId: account.id, correlationId });
    await this.publish({ event: 'account.email_verification_requested', accountId: account.id, email: account.email ?? '', token: otp.token, correlationId });
    this.logger.info({ accountId: account.id, correlationId }, 'Cuenta registrada');
    return { message: 'Verificá tu email para activar la cuenta' };
  }

  async verify(body: unknown, correlationId: string) {
    const { token } = this.parse(VerifyEmailSchema, body);
    const tokenHash = digest(token);
    const accountId = await this.db.$transaction(async (tx) => {
      const existing = await tx.oneTimeToken.findUnique({ where: { tokenHash } });
      if (!existing || (existing.type !== 'EMAIL_VERIFICATION' && existing.type !== 'EMAIL_CHANGE')) throw failure(400, 'TOKEN_INVALID', 'El token no es válido');
      const now = new Date();
      const consumed = await tx.oneTimeToken.updateMany({ where: { id: existing.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (consumed.count !== 1) throw failure(400, 'TOKEN_EXPIRED', 'El token venció o ya fue usado');
      if (existing.type === 'EMAIL_CHANGE') {
        if (!existing.newEmail) throw failure(400, 'TOKEN_INVALID', 'El token no es válido');
        await tx.account.update({ where: { id: existing.accountId }, data: { email: existing.newEmail, isEmailVerified: true } });
        return existing.accountId;
      }
      await tx.account.update({ where: { id: existing.accountId }, data: { isEmailVerified: true } });
      return existing.accountId;
    });
    this.logger.info({ accountId, correlationId }, 'Email verificado');
    return { message: 'Email verificado' };
  }

  async resend(body: unknown, correlationId: string) {
    const { email } = this.parse(ResendVerificationSchema, body);
    const account = await this.db.account.findUnique({ where: { email } });
    if (account?.isEmailVerified) throw failure(400, 'EMAIL_ALREADY_VERIFIED', 'El email ya fue verificado');
    if (account?.isActive) {
      const otp = this.verificationToken();
      await this.db.oneTimeToken.create({ data: { accountId: account.id, tokenHash: otp.tokenHash, expiresAt: otp.expiresAt, type: 'EMAIL_VERIFICATION' } });
      await this.publish({ event: 'account.email_verification_requested', accountId: account.id, email: account.email ?? '', token: otp.token, correlationId });
    }
    return { message: 'Si la dirección es válida, recibirás un nuevo email' };
  }
}
