import { createHash, randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { RegisterDto } from '@aurora/contracts/accounts';
import { argon2id, hash, verify } from 'argon2';
import type { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import type { Environment } from '../../../config/env';
import { AccountsDatabase } from './accounts.database';
import { createOtp, hashOtp } from './otp';
import { isWeakPassword } from './password';
import { cookieValue, signAccessToken, type ClientPayload } from '../session';

function error(status: number, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

@Injectable()
export class AuthService {
  private readonly redis: Redis;

  constructor(
    @Inject(AccountsDatabase) private readonly db: AccountsDatabase,
    @InjectQueue('accounts') private readonly queue: Queue,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
  ) {
    this.redis = new Redis(this.config.get('REDIS_URL', { infer: true }) || process.env.REDIS_URL || 'redis://127.0.0.1:6379', { lazyConnect: true });
  }

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
  }

  private jwtSecret(): string {
    return this.config.get('JWT_SECRET', { infer: true }) || process.env.JWT_SECRET || '';
  }

  private accessSeconds(): number {
    return this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }) || Number(process.env.JWT_ACCESS_TTL_SECONDS || 900);
  }

  private refreshDays(): number {
    return this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) || Number(process.env.JWT_REFRESH_TTL_DAYS || 30);
  }

  private loginWindowSeconds(): number {
    return this.config.get('LOGIN_FAIL_WINDOW_SECONDS', { infer: true }) || Number(process.env.LOGIN_FAIL_WINDOW_SECONDS || 900);
  }

  private loginMaxAttempts(): number {
    return this.config.get('LOGIN_FAIL_MAX_ATTEMPTS', { infer: true }) || this.config.get('LOGIN_FAIL_MAX', { infer: true }) || Number(process.env.LOGIN_FAIL_MAX_ATTEMPTS || process.env.LOGIN_FAIL_MAX || 6);
  }

  private tokenHash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private setAuthCookies(response: Response, account: { id: string; email: string; isEmailVerified: boolean }, refreshToken: string, refreshTokenId: string): void {
    const now = Math.floor(Date.now() / 1000);
    const accessToken = signAccessToken({
      sub: account.id,
      email: account.email,
      isEmailVerified: account.isEmailVerified,
      refreshTokenId,
      iat: now,
      exp: now + this.accessSeconds(),
    }, this.jwtSecret());
    response.cookie('access_token', accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: this.accessSeconds() * 1000,
    });
    response.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/auth/refresh',
      maxAge: this.refreshDays() * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(response: Response): void {
    response.clearCookie('access_token', { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
    response.clearCookie('refresh_token', { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth/refresh' });
  }

  private ensureGuestCookie(request: { headers: { cookie?: string } }, response: Response): string | undefined {
    const header = request.headers.cookie;
    let guestId: string | undefined;
    if (header) {
      guestId = header.split(';').map((item) => item.trim()).find((item) => item.startsWith('guestId='))?.slice('guestId='.length);
    }
    if (!guestId) {
      guestId = randomUUID();
      response.cookie('guestId', guestId, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 90 * 24 * 60 * 60 * 1000,
      });
    }
    return guestId;
  }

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

  async login(input: { email: string; password: string }, correlationId: string, request: Request, response: Response): Promise<Record<string, unknown>> {
    const email = input.email.trim().toLowerCase();
    const key = `login:fail:${email}`;
    const failures = Number(await this.redis.get(key) || 0);
    if (failures >= this.loginMaxAttempts()) throw error(429, 'ACCOUNT_LOCKED', 'La cuenta está bloqueada por 15 minutos');

    const account = await this.db.account.findUnique({ where: { email } });
    const validPassword = account?.passwordHash ? await verify(account.passwordHash, input.password).catch(() => false) : false;
    if (!account || !account.isActive || !validPassword) {
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, this.loginWindowSeconds());
      if (count >= this.loginMaxAttempts()) throw error(429, 'ACCOUNT_LOCKED', 'La cuenta está bloqueada por 15 minutos');
      throw error(401, 'INVALID_CREDENTIALS', 'Email o contraseña incorrectos');
    }
    if (!account.isEmailVerified) throw error(403, 'EMAIL_NOT_VERIFIED', 'Verificá tu email antes de iniciar sesión');

    await this.redis.del(key);
    const refreshToken = randomUUID();
    const refreshTokenRecord = await this.db.refreshToken.create({
      data: {
        accountId: account.id,
        tokenHash: this.tokenHash(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshDays() * 24 * 60 * 60 * 1000),
      },
    });
    const guestId = this.ensureGuestCookie(request, response);
    this.setAuthCookies(response, account, refreshToken, refreshTokenRecord.id);
    await this.queue.add('account.logged_in', {
      event: 'account.logged_in',
      accountId: account.id,
      correlationId,
      ...(guestId ? { guestId } : {}),
    });
    this.logger.info({ accountId: account.id, correlationId, guestId: guestId || undefined }, 'Inicio de sesión');
    return {
      id: account.id,
      firstName: account.firstName,
      lastName: account.lastName,
      email: account.email,
      isEmailVerified: account.isEmailVerified,
      dni: account.dni ?? undefined,
      phone: account.phone ?? undefined,
      birthDate: account.birthDate?.toISOString().slice(0, 10),
      createdAt: account.createdAt.toISOString(),
    };
  }

  async refresh(request: Request, response: Response, correlationId: string): Promise<{ message: string }> {
    const token = cookieValue(request, 'refresh_token');
    if (!token) {
      this.clearAuthCookies(response);
      this.logger.warn({ correlationId, reason: 'missing_refresh_token' }, 'Renovación de sesión rechazada');
      throw error(401, 'TOKEN_EXPIRED', 'La sesión venció o ya fue renovada');
    }
    const tokenHash = this.tokenHash(token);
    const existing = await this.db.refreshToken.findUnique({ where: { tokenHash } });
    if (!existing) {
      this.clearAuthCookies(response);
      this.logger.warn({ correlationId, reason: 'unknown_refresh_token' }, 'Renovación de sesión rechazada');
      throw error(401, 'TOKEN_EXPIRED', 'La sesión venció o ya fue renovada');
    }
    if (existing.revokedAt || existing.expiresAt <= new Date()) {
      if (existing.revokedAt) {
        await this.db.refreshToken.updateMany({
          where: { accountId: existing.accountId, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { revokedAt: new Date() },
        });
      }
      this.clearAuthCookies(response);
      this.logger.warn({ accountId: existing.accountId, correlationId, reason: existing.revokedAt ? 'reused_refresh_token' : 'expired_refresh_token' }, 'Renovación de sesión rechazada');
      throw error(401, 'TOKEN_EXPIRED', 'La sesión venció o ya fue renovada');
    }

    const newToken = randomUUID();
    const now = new Date();
    const rotated = await this.db.$transaction(async (tx) => {
      const result = await tx.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      if (result.count !== 1) return undefined;
      const created = await tx.refreshToken.create({
        data: {
          accountId: existing.accountId,
          tokenHash: this.tokenHash(newToken),
          expiresAt: new Date(now.getTime() + this.refreshDays() * 24 * 60 * 60 * 1000),
        },
      });
      return created.id;
    });
    if (!rotated) {
      await this.db.refreshToken.updateMany({
        where: { accountId: existing.accountId, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: new Date() },
      });
      this.clearAuthCookies(response);
      this.logger.warn({ accountId: existing.accountId, correlationId, reason: 'concurrent_refresh_reuse' }, 'Renovación de sesión rechazada');
      throw error(401, 'TOKEN_EXPIRED', 'La sesión venció o ya fue renovada');
    }
    const account = await this.db.account.findUniqueOrThrow({ where: { id: existing.accountId } });
    this.ensureGuestCookie(request, response);
    this.setAuthCookies(response, account, newToken, rotated);
    this.logger.info({ accountId: account.id, correlationId }, 'Sesión renovada');
    return { message: 'Sesión renovada' };
  }

  async logout(request: Request, response: Response, client: ClientPayload, correlationId: string): Promise<{ message: string }> {
    const refreshToken = cookieValue(request, 'refresh_token');
    if (client.refreshTokenId) {
      const revoked = await this.db.refreshToken.updateMany({
        where: { accountId: client.sub, id: client.refreshTokenId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count === 0 && refreshToken) {
        await this.db.refreshToken.updateMany({
          where: { accountId: client.sub, tokenHash: this.tokenHash(refreshToken), revokedAt: null },
          data: { revokedAt: new Date() },
        });
      } else if (revoked.count === 0 && !refreshToken) {
        const latest = await this.db.refreshToken.findFirst({
          where: { accountId: client.sub, revokedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (latest) {
          await this.db.refreshToken.update({
            where: { id: latest.id },
            data: { revokedAt: new Date() },
          });
        }
      }
    } else if (refreshToken) {
      await this.db.refreshToken.updateMany({
        where: { accountId: client.sub, tokenHash: this.tokenHash(refreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } else {
      const latest = await this.db.refreshToken.findFirst({
        where: { accountId: client.sub, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (latest) {
        await this.db.refreshToken.update({
          where: { id: latest.id },
          data: { revokedAt: new Date() },
        });
      }
    }
    this.clearAuthCookies(response);
    this.logger.info({ accountId: client.sub, correlationId }, 'Sesión cerrada');
    return { message: 'Sesión cerrada' };
  }

  async logoutAll(response: Response, client: ClientPayload, correlationId: string): Promise<{ message: string }> {
    await this.db.refreshToken.updateMany({
      where: { accountId: client.sub, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.clearAuthCookies(response);
    this.logger.info({ accountId: client.sub, correlationId }, 'Todas las sesiones cerradas');
    return { message: 'Todas las sesiones cerradas' };
  }
}
