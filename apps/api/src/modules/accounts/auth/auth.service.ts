import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { LoginDto, ProfileDto, RegisterDto, ResetPasswordDto } from '@aurora/contracts/accounts';
import { argon2id, hash, verify } from 'argon2';
import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import Redis from 'ioredis';
import type { OnModuleDestroy } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';
import type { Environment } from '../../../config/env';
import { AccountsDatabase } from './accounts.database';
import { createOtp, hashOtp } from './otp';
import { isWeakPassword } from './password';
import { createPasswordResetToken, hashPasswordResetToken } from './password-reset-token';

function error(status: number, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

@Injectable()
export class AuthService implements OnModuleDestroy {
  private readonly redis: Redis;
  constructor(
    @Inject(AccountsDatabase) private readonly db: AccountsDatabase,
    @InjectQueue('accounts') private readonly queue: Queue,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
    @Inject(JwtService) private readonly jwt: JwtService,
  ) { this.redis = new Redis(this.config.get('REDIS_URL', { infer: true })); }

  async onModuleDestroy(): Promise<void> { await this.redis.quit(); }

  private async tokens(account: { id: string; email: string | null; isEmailVerified: boolean }, sessionId: string, refresh: string) {
    return { access: await this.jwt.signAsync({ sub: account.id, email: account.email ?? '', isEmailVerified: account.isEmailVerified, sessionId }, { secret: this.config.get('JWT_SECRET', { infer: true }), expiresIn: this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }), algorithm: 'HS256' }), refresh };
  }

  async login(input: LoginDto, guestId: string | undefined, correlationId: string) {
    const key = `login:fail:${input.email}`;
    const max = this.config.get('LOGIN_FAIL_MAX', { infer: true });
    if (Number(await this.redis.get(key)) >= max) throw error(429, 'ACCOUNT_LOCKED', 'Cuenta bloqueada temporalmente');
    const account = await this.db.account.findUnique({ where: { email: input.email } });
    const valid = account?.passwordHash ? await verify(account.passwordHash, input.password) : false;
    if (!valid || !account?.isActive) {
      await this.redis.eval("local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n", 1, key, this.config.get('LOGIN_FAIL_WINDOW_SECONDS', { infer: true }));
      throw error(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
    }
    if (!account.isEmailVerified) throw error(403, 'EMAIL_NOT_VERIFIED', 'Email no verificado');
    await this.redis.del(key);
    const refresh = randomUUID();
    const sessionId = randomUUID();
    await this.db.refreshToken.create({ data: { accountId: account.id, sessionId, tokenHash: hashOtp(refresh), expiresAt: new Date(Date.now() + this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000) } });
    await this.queue.add('account.logged_in', { event: 'account.logged_in', accountId: account.id, ...(guestId ? { guestId } : {}), correlationId });
    this.logger.info({ accountId: account.id, correlationId }, 'Inicio de sesión');
    const profile: ProfileDto = { id: account.id, firstName: account.firstName ?? '', lastName: account.lastName ?? '', email: account.email ?? '', isEmailVerified: account.isEmailVerified, createdAt: account.createdAt.toISOString(), ...(account.dni ? { dni: account.dni } : {}), ...(account.phone ? { phone: account.phone } : {}), ...(account.birthDate ? { birthDate: account.birthDate.toISOString().slice(0, 10) } : {}) };
    return { profile, ...await this.tokens(account, sessionId, refresh) };
  }

  async refresh(token: string | undefined, correlationId: string) {
    if (!token) throw error(401, 'TOKEN_EXPIRED', 'Sesión vencida');
    const now = new Date();
    const refresh = randomUUID();
    const sessionId = randomUUID();
    const result = await this.db.$transaction(async (tx) => {
      const found = await tx.refreshToken.findUnique({ where: { tokenHash: hashOtp(token) }, include: { account: true } });
      if (!found) return null;
      const changed = await tx.refreshToken.updateMany({ where: { id: found.id, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now } });
      if (!changed.count) {
        if (found.revokedAt || found.expiresAt > now) {
          await tx.refreshToken.updateMany({ where: { accountId: found.accountId, revokedAt: null }, data: { revokedAt: now } });
          this.logger.error({ accountId: found.accountId, correlationId }, 'Reutilización de token');
        }
        return null;
      }
      if (!found.account.isActive) return null;
      await tx.refreshToken.create({ data: { accountId: found.accountId, sessionId, tokenHash: hashOtp(refresh), expiresAt: new Date(now.getTime() + this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000) } });
      return found.account;
    });
    if (!result) throw error(401, 'TOKEN_EXPIRED', 'Sesión vencida');
    return this.tokens(result, sessionId, refresh);
  }

  async logout(accountId: string, sessionId?: string): Promise<{ ok: true }> {
    await this.db.refreshToken.updateMany({ where: { accountId, revokedAt: null, ...(sessionId ? { sessionId } : {}) }, data: { revokedAt: new Date() } });
    return { ok: true };
  }

  private expiresAt(): Date {
    return new Date(Date.now() + this.config.get('OTP_VERIFY_TTL_HOURS', { infer: true }) * 3_600_000);
  }

  async register(input: RegisterDto, correlationId: string): Promise<{ message: string }> {
    if (isWeakPassword(input.password)) throw error(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    const passwordHash = await hash(input.password, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const otp = createOtp();
    let account: { id: string; email: string | null };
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
        { name: 'account.email_verification_requested', data: { event: 'account.email_verification_requested', accountId: account.id, email: account.email ?? '', token: otp.token, correlationId } },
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
    const result = await this.db.$transaction(async (tx) => {
      const found = await tx.oneTimeToken.findUnique({ where: { tokenHash } });
      if (!found || (found.type !== 'EMAIL_VERIFICATION' && found.type !== 'EMAIL_CHANGE')) throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
      const result = await tx.oneTimeToken.updateMany({ where: { id: found.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (result.count !== 1) throw error(400, 'TOKEN_EXPIRED', 'El enlace venció o ya fue usado');
      if (found.type === 'EMAIL_CHANGE') {
        if (!found.newEmail) throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
        try {
          await tx.account.update({ where: { id: found.accountId }, data: { email: found.newEmail, isEmailVerified: true } });
        } catch (cause) {
          if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') throw error(409, 'EMAIL_TAKEN', 'El email ya está registrado');
          throw cause;
        }
        return { accountId: found.accountId, emailChange: true };
      }
      await tx.account.update({ where: { id: found.accountId }, data: { isEmailVerified: true } });
      return { accountId: found.accountId, emailChange: false };
    });
    this.logger.info({ accountId: result.accountId, correlationId, ...(result.emailChange ? { emailChanged: true } : {}) }, result.emailChange ? 'Email cambiado' : 'Email verificado');
    return { message: 'Email verificado' };
  }

  async resendVerification(email: string, correlationId: string): Promise<{ message: string }> {
    const account = await this.db.account.findUnique({ where: { email: email.toLowerCase() } });
    if (account?.isEmailVerified) throw error(400, 'EMAIL_ALREADY_VERIFIED', 'El email ya está verificado');
    if (account?.isActive) {
      const otp = createOtp();
      await this.db.oneTimeToken.create({ data: { accountId: account.id, tokenHash: otp.tokenHash, type: 'EMAIL_VERIFICATION', expiresAt: this.expiresAt() } });
      try {
        await this.queue.add('account.email_verification_requested', { event: 'account.email_verification_requested', accountId: account.id, email: account.email ?? '', token: otp.token, correlationId });
      } catch (cause) {
        this.logger.error({ accountId: account.id, correlationId, event: 'account.email_verification_requested', error: { name: cause instanceof Error ? cause.name : 'UnknownError' } }, 'Falló la publicación de eventos');
        throw cause;
      }
      this.logger.info({ accountId: account.id, correlationId }, 'Verificación solicitada');
    }
    return { message: 'Si la dirección es válida, recibirás un nuevo email' };
  }

  async googleLogin(profile: {
    id: string;
    displayName?: string;
    name?: { givenName?: string; familyName?: string };
    emails?: Array<{ value: string }>;
    _json?: { email_verified?: boolean };
  }, guestId: string | undefined, correlationId: string) {
    const email = profile.emails?.[0]?.value?.trim().toLowerCase();
    if (!email || profile._json?.email_verified === false) {
      throw error(403, 'EMAIL_NOT_VERIFIED', 'Google no confirmó el email');
    }
    let account = await this.db.account.findUnique({ where: { googleId: profile.id } });
    let created = false;
    if (!account) {
      account = await this.db.account.findUnique({ where: { email } });
      if (account) {
        account = await this.db.account.update({ where: { id: account.id }, data: { googleId: profile.id, isEmailVerified: true } });
      } else {
        const firstName = (profile.name?.givenName ?? profile.displayName?.split(/\s+/)[0] ?? 'Cliente').slice(0, 60);
        const lastName = (profile.name?.familyName ?? profile.displayName?.split(/\s+/).slice(1).join(' ') ?? 'Aurora').slice(0, 60);
        account = await this.db.account.create({
          data: { firstName, lastName, email, googleId: profile.id, isEmailVerified: true, acceptedTermsAt: new Date(), preference: { create: {} } },
        });
        created = true;
      }
    }
    if (!account.isActive) throw error(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
    if (created) {
      await this.queue.add('account.registered', { event: 'account.registered', accountId: account.id, correlationId });
    }
    const refresh = randomUUID();
    const sessionId = randomUUID();
    await this.db.refreshToken.create({
      data: {
        accountId: account.id,
        sessionId,
        tokenHash: hashOtp(refresh),
        expiresAt: new Date(Date.now() + this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000),
      },
    });
    await this.queue.add('account.logged_in', { event: 'account.logged_in', accountId: account.id, ...(guestId ? { guestId } : {}), correlationId });
    this.logger.info({ accountId: account.id, correlationId, google: true }, 'Inicio de sesión con Google');
    const profileDto: ProfileDto = {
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
    return { profile: profileDto, ...await this.tokens(account, sessionId, refresh) };
  }

  async forgotPassword(email: string, correlationId: string): Promise<{ message: string }> {
    const account = await this.db.account.findUnique({ where: { email: email.toLowerCase() } });
    if (account?.isActive) {
      const token = createPasswordResetToken();
      await this.db.oneTimeToken.create({
        data: {
          accountId: account.id,
          tokenHash: hashPasswordResetToken(token),
          type: 'PASSWORD_RESET',
          expiresAt: new Date(Date.now() + this.config.get('OTP_RESET_TTL_HOURS', { infer: true }) * 3_600_000),
        },
      });
      await this.queue.add('account.password_reset_requested', {
        event: 'account.password_reset_requested',
        accountId: account.id,
        email: account.email ?? '',
        token,
        correlationId,
      });
      this.logger.info({ accountId: account.id, correlationId }, 'Recuperación de contraseña solicitada');
    }
    return { message: 'Si la dirección es válida, recibirás un email' };
  }

  async resetPassword(input: ResetPasswordDto, correlationId: string): Promise<{ message: string }> {
    if (isWeakPassword(input.newPassword)) throw error(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    const tokenHash = hashPasswordResetToken(input.token);
    const now = new Date();
    const passwordHash = await hash(input.newPassword, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const accountId = await this.db.$transaction(async (tx) => {
      const found = await tx.oneTimeToken.findUnique({ where: { tokenHash } });
      if (!found || found.type !== 'PASSWORD_RESET') throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
      const result = await tx.oneTimeToken.updateMany({
        where: { id: found.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (result.count !== 1) throw error(400, 'TOKEN_EXPIRED', 'El enlace venció o ya fue usado');
      await tx.account.update({ where: { id: found.accountId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({ where: { accountId: found.accountId, revokedAt: null }, data: { revokedAt: now } });
      return found.accountId;
    });
    this.logger.info({ accountId, correlationId }, 'Contraseña restablecida');
    return { message: 'Contraseña actualizada' };
  }
}
