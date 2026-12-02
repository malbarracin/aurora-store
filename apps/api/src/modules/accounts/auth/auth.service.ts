import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import type { LoginDto, ProfileDto, RegisterDto, ResetPasswordDto } from '@aurora/contracts/accounts';
import { argon2id, hash, verify } from 'argon2';
import type { Queue } from 'bullmq';
import Redis from 'ioredis';
import { PinoLogger } from 'nestjs-pino';
import type { Environment } from '../../../config/env';
import { AccountsDatabase } from './accounts.database';
import { createOtp, hashOtp, pendingCredentialTokens } from './otp';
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
  ) {
    this.redis = new Redis(this.config.get('REDIS_URL', { infer: true }));
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }

  private expiresAt(): Date {
    return new Date(Date.now() + this.config.get('OTP_VERIFY_TTL_HOURS', { infer: true }) * 3_600_000);
  }

  private profile(account: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    isEmailVerified: boolean;
    dni?: string | null;
    phone?: string | null;
    birthDate?: Date | null;
    createdAt: Date;
  }): ProfileDto {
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

  private async tokens(account: { id: string; email: string | null; isEmailVerified: boolean }, sessionId: string, refresh: string) {
    const access = await this.jwt.signAsync(
      { sub: account.id, email: account.email ?? '', isEmailVerified: account.isEmailVerified, sessionId },
      {
        secret: this.config.get('JWT_SECRET', { infer: true }),
        expiresIn: this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }),
        algorithm: 'HS256',
      },
    );
    return { access, refresh };
  }

  async register(input: RegisterDto, correlationId: string): Promise<{ message: string }> {
    if (isWeakPassword(input.password)) throw error(422, 'WEAK_PASSWORD', 'La contraseña es demasiado débil');
    const passwordHash = await hash(input.password, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const otp = createOtp();
    let account: { id: string; email: string | null };
    try {
      account = await this.db.account.create({
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email.toLowerCase(),
          passwordHash,
          acceptedTermsAt: new Date(),
          preference: { create: { newsletter: input.newsletter } },
          oneTimeTokens: { create: { tokenHash: otp.tokenHash, type: 'EMAIL_VERIFICATION', expiresAt: this.expiresAt() } },
        },
        select: { id: true, email: true },
      });
    } catch (cause) {
      if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') {
        throw error(409, 'EMAIL_TAKEN', 'El email ya está registrado');
      }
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
    const now = new Date();
    const result = await this.db.$transaction(async (tx) => {
      const found = await tx.oneTimeToken.findUnique({ where: { tokenHash: hashOtp(token) } });
      if (!found || (found.type !== 'EMAIL_VERIFICATION' && found.type !== 'EMAIL_CHANGE')) throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
      const result = await tx.oneTimeToken.updateMany({ where: { id: found.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (result.count !== 1) throw error(400, 'TOKEN_EXPIRED', 'El enlace venció o ya fue usado');
      const account = await tx.account.findUnique({ where: { id: found.accountId }, select: { isActive: true } });
      if (!account?.isActive) throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
      if (found.type === 'EMAIL_CHANGE') {
        if (!found.newEmail) throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
        try {
          await tx.account.update({ where: { id: found.accountId }, data: { email: found.newEmail, isEmailVerified: true } });
        } catch (cause) {
          if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') throw error(409, 'EMAIL_TAKEN', 'El email ya está registrado');
          throw cause;
        }
        // El email es una credencial: al cambiarlo dejan de servir los enlaces enviados al correo anterior y las sesiones abiertas.
        await tx.oneTimeToken.updateMany({ where: pendingCredentialTokens(found.accountId), data: { usedAt: now } });
        await tx.refreshToken.updateMany({ where: { accountId: found.accountId, revokedAt: null }, data: { revokedAt: now } });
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
        this.logger.info({ accountId: account.id, correlationId }, 'Verificación solicitada');
      } catch (cause) {
        this.logger.error({ accountId: account.id, correlationId, event: 'account.email_verification_requested', error: { name: cause instanceof Error ? cause.name : 'UnknownError' } }, 'Falló la publicación de eventos');
        throw cause;
      }
    }
    return { message: 'Si la dirección es válida, recibirás un nuevo email' };
  }

  async login(input: LoginDto, guestId: string | undefined, correlationId: string) {
    const email = input.email.trim().toLowerCase();
    const key = `login:fail:${email}`;
    const maxAttempts = this.config.get('LOGIN_FAIL_MAX_ATTEMPTS', { infer: true }) || this.config.get('LOGIN_FAIL_MAX', { infer: true }) || 6;
    const lockAt = 5;
    const windowSeconds = this.config.get('LOGIN_FAIL_WINDOW_SECONDS', { infer: true }) || 900;
    if (Number(await this.redis.get(key) || 0) >= lockAt) {
      throw error(429, 'ACCOUNT_LOCKED', 'La cuenta está bloqueada por 15 minutos');
    }
    const account = await this.db.account.findUnique({ where: { email } });
    const valid = account?.passwordHash ? await verify(account.passwordHash, input.password).catch(() => false) : false;
    if (!account || !account.isActive || !valid) {
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, windowSeconds);
      if (count >= maxAttempts) throw error(429, 'ACCOUNT_LOCKED', 'La cuenta está bloqueada por 15 minutos');
      throw error(401, 'INVALID_CREDENTIALS', 'Email o contraseña incorrectos');
    }
    if (!account.isEmailVerified) throw error(403, 'EMAIL_NOT_VERIFIED', 'Verificá tu email antes de iniciar sesión');
    await this.redis.del(key);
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
    await this.queue.add('account.logged_in', { event: 'account.logged_in', accountId: account.id, correlationId, ...(guestId ? { guestId } : {}) });
    this.logger.info({ accountId: account.id, correlationId }, 'Inicio de sesión');
    return { profile: this.profile(account), ...await this.tokens(account, sessionId, refresh) };
  }

  async refresh(token: string | undefined, correlationId: string) {
    if (!token) {
      this.logger.warn({ correlationId, reason: 'missing_refresh_token' }, 'Renovación de sesión rechazada');
      throw error(401, 'TOKEN_EXPIRED', 'Sesión vencida');
    }
    const now = new Date();
    const refresh = randomUUID();
    const sessionId = randomUUID();
    const result = await this.db.$transaction(async (tx) => {
      const found = await tx.refreshToken.findUnique({ where: { tokenHash: hashOtp(token) }, include: { account: true } });
      if (!found) return null;
      if (found.expiresAt <= now) return null;
      if (found.revokedAt) {
        await tx.refreshToken.updateMany({ where: { accountId: found.accountId, revokedAt: null }, data: { revokedAt: now } });
        return { reuseAccountId: found.accountId };
      }
      const changed = await tx.refreshToken.updateMany({ where: { id: found.id, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now } });
      if (!changed.count) return null;
      if (!found.account.isActive) return null;
      await tx.refreshToken.create({
        data: {
          accountId: found.accountId,
          sessionId,
          tokenHash: hashOtp(refresh),
          expiresAt: new Date(now.getTime() + this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000),
        },
      });
      return { account: found.account, sessionId };
    });
    if (!result) {
      this.logger.warn({ correlationId, reason: 'refresh_token_rejected' }, 'Renovación de sesión rechazada');
      throw error(401, 'TOKEN_EXPIRED', 'Sesión vencida');
    }
    if ('reuseAccountId' in result) {
      this.logger.error({ accountId: result.reuseAccountId, correlationId }, 'Reutilización de token');
      throw error(401, 'TOKEN_EXPIRED', 'Sesión vencida');
    }
    this.logger.info({ accountId: result.account.id, correlationId }, 'Sesión renovada');
    return this.tokens(result.account, result.sessionId, refresh);
  }

  async logout(accountId: string, sessionId?: string, correlationId?: string): Promise<{ ok: true }> {
    await this.db.refreshToken.updateMany({
      where: { accountId, revokedAt: null, ...(sessionId ? { sessionId } : {}) },
      data: { revokedAt: new Date() },
    });
    this.logger.info({ accountId, correlationId }, sessionId ? 'Sesión cerrada' : 'Todas las sesiones cerradas');
    return { ok: true };
  }

  async googleLogin(profile: {
    id: string;
    displayName?: string;
    name?: { givenName?: string; familyName?: string };
    emails?: Array<{ value: string }>;
    _json?: { email_verified?: boolean };
  }, guestId: string | undefined, correlationId: string) {
    const email = profile.emails?.[0]?.value?.trim().toLowerCase();
    if (!email || profile._json?.email_verified !== true) throw error(403, 'EMAIL_NOT_VERIFIED', 'Google no confirmó el email');
    let account = await this.db.account.findUnique({ where: { googleId: profile.id } });
    let created = false;
    if (!account) {
      account = await this.db.account.findUnique({ where: { email } });
      if (account) {
        if (!account.isActive || (account.googleId && account.googleId !== profile.id)) throw error(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
        const accountId = account.id;
        account = await this.db.$transaction(async (tx) => {
          const now = new Date();
          if (!account!.isEmailVerified) {
            const claimed = await tx.account.updateMany({
              where: { id: accountId, isEmailVerified: false, isActive: true, googleId: null },
              data: { googleId: profile.id, isEmailVerified: true, passwordHash: null },
            });
            if (claimed.count !== 1) throw error(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
            await tx.oneTimeToken.updateMany({ where: { accountId, usedAt: null }, data: { usedAt: now } });
            await tx.refreshToken.updateMany({ where: { accountId, revokedAt: null }, data: { revokedAt: now } });
            return tx.account.findUniqueOrThrow({ where: { id: accountId } });
          }
          return tx.account.update({ where: { id: accountId }, data: { googleId: profile.id, isEmailVerified: true } });
        });
      } else {
        const firstName = (profile.name?.givenName ?? profile.displayName?.split(/\s+/)[0] ?? 'Cliente').slice(0, 60);
        const lastName = (profile.name?.familyName ?? profile.displayName?.split(/\s+/).slice(1).join(' ') ?? 'Aurora').slice(0, 60);
        account = await this.db.account.create({ data: { firstName, lastName, email, googleId: profile.id, isEmailVerified: true, acceptedTermsAt: new Date(), preference: { create: {} } } });
        created = true;
      }
    }
    if (!account.isActive) throw error(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
    if (created) await this.queue.add('account.registered', { event: 'account.registered', accountId: account.id, correlationId });
    const refresh = randomUUID();
    const sessionId = randomUUID();
    await this.db.refreshToken.create({ data: { accountId: account.id, sessionId, tokenHash: hashOtp(refresh), expiresAt: new Date(Date.now() + this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000) } });
    await this.queue.add('account.logged_in', { event: 'account.logged_in', accountId: account.id, ...(guestId ? { guestId } : {}), correlationId });
    this.logger.info({ accountId: account.id, correlationId, google: true }, 'Inicio de sesión con Google');
    return { profile: this.profile(account), ...await this.tokens(account, sessionId, refresh) };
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
    const now = new Date();
    const passwordHash = await hash(input.newPassword, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const accountId = await this.db.$transaction(async (tx) => {
      const found = await tx.oneTimeToken.findUnique({ where: { tokenHash: hashPasswordResetToken(input.token) } });
      if (!found || found.type !== 'PASSWORD_RESET') throw error(400, 'TOKEN_INVALID', 'El enlace no es válido');
      const result = await tx.oneTimeToken.updateMany({ where: { id: found.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (result.count !== 1) throw error(400, 'TOKEN_EXPIRED', 'El enlace venció o ya fue usado');
      await tx.account.update({ where: { id: found.accountId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({ where: { accountId: found.accountId, revokedAt: null }, data: { revokedAt: now } });
      await tx.oneTimeToken.updateMany({ where: pendingCredentialTokens(found.accountId), data: { usedAt: now } });
      return found.accountId;
    });
    this.logger.info({ accountId, correlationId }, 'Contraseña restablecida');
    return { message: 'Contraseña actualizada' };
  }
}
