import { Body, Controller, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { Environment } from '../../../config/env';
import { CurrentClient, type ClientPayload } from '../decorators/current-client.decorator';
import { GuestIdParam } from '../decorators/guest-id.decorator';
import { SessionGuard } from './guards/session.guard';
import { OriginGuard } from './guards/origin.guard';
import { correlationId } from '../../../common/correlation';
import { AuthService } from './auth.service';
import { parseLogin, parseRegister, parseResendVerification, parseVerifyEmail } from './dto/auth.dto';

const errorSchema: SchemaObject = { type: 'object', required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' }, message: { type: 'string' }, correlationId: { type: 'string' }, details: { type: 'object', additionalProperties: true } } };
const messageSchema: SchemaObject = { type: 'object', required: ['message'], properties: { message: { type: 'string', example: 'Email verificado' } } };
const emailProperty = { type: 'string', format: 'email', example: 'cliente@example.com' } as const;

@ApiTags('accounts')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  private cookies(res: Response, tokens?: { access: string; refresh: string }): void {
    const common = { httpOnly: true, secure: true, sameSite: 'lax' as const, domain: this.config.get('COOKIE_DOMAIN', { infer: true }) || undefined };
    if (tokens) {
      res.cookie('access_token', tokens.access, { ...common, path: '/', maxAge: this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }) * 1000 });
      res.cookie('refresh_token', tokens.refresh, { ...common, path: '/auth/refresh', maxAge: this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000 });
    } else {
      res.clearCookie('access_token', { ...common, path: '/' });
      res.clearCookie('refresh_token', { ...common, path: '/auth/refresh' });
    }
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(OriginGuard)
  @ApiOperation({ summary: 'Iniciar sesión' })
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: { email: emailProperty, password: { type: 'string', format: 'password' } } } })
  @ApiResponse({ status: 200, description: 'Perfil y cookies', schema: { type: 'object', required: ['id', 'firstName', 'lastName', 'email', 'isEmailVerified', 'createdAt'], properties: { id: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, email: emailProperty, isEmailVerified: { type: 'boolean' }, createdAt: { type: 'string', format: 'date-time' }, dni: { type: 'string' }, phone: { type: 'string' }, birthDate: { type: 'string', format: 'date' } } } })
  @ApiResponse({ status: 401, description: 'INVALID_CREDENTIALS', schema: errorSchema })
  @ApiResponse({ status: 403, description: 'EMAIL_NOT_VERIFIED or ORIGIN_NOT_ALLOWED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'ACCOUNT_LOCKED', schema: errorSchema })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response, @GuestIdParam() guestId?: string) {
    const result = await this.auth.login(parseLogin(body), guestId, correlationId(req));
    this.cookies(res, result);
    return result.profile;
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Renovar sesión' })
  @ApiResponse({ status: 200, description: 'Cookies rotadas', schema: { type: 'object', properties: { ok: { type: 'boolean', example: true } } } })
  @ApiResponse({ status: 401, description: 'TOKEN_EXPIRED', schema: errorSchema })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const result = await this.auth.refresh((req.cookies as Record<string, string> | undefined)?.refresh_token, correlationId(req));
      this.cookies(res, result);
      return { ok: true };
    } catch (cause) { this.cookies(res); throw cause; }
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: 'Cerrar sesión actual' })
  @ApiResponse({ status: 200, description: 'Sesión cerrada', schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', example: true } } } })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema })
  async logout(@CurrentClient() client: ClientPayload, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(client.id, client.sessionId); this.cookies(res); return result;
  }

  @Post('logout-all')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: 'Cerrar todas las sesiones' })
  @ApiResponse({ status: 200, description: 'Sesiones cerradas', schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', example: true } } } })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema })
  async logoutAll(@CurrentClient() client: ClientPayload, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(client.id); this.cookies(res); return result;
  }

  @Post('register')
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_REGISTER_LIMIT || 10), ttl: () => Number(process.env.THROTTLE_TTL || 60) * 1000 } })
  @ApiOperation({ summary: 'Registrar una cuenta' })
  @ApiBody({ schema: { type: 'object', required: ['firstName', 'lastName', 'email', 'password', 'acceptTerms'], properties: { firstName: { type: 'string', minLength: 1, maxLength: 60, example: 'Ana' }, lastName: { type: 'string', minLength: 1, maxLength: 60, example: 'Pérez' }, email: emailProperty, password: { type: 'string', minLength: 8, format: 'password' }, acceptTerms: { type: 'boolean', enum: [true] }, newsletter: { type: 'boolean', default: false } } } })
  @ApiResponse({ status: 201, description: 'Cuenta creada', schema: messageSchema })
  @ApiResponse({ status: 409, description: 'EMAIL_TAKEN', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'WEAK_PASSWORD, TERMS_REQUIRED o VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'TOO_MANY_REQUESTS', schema: errorSchema })
  register(@Body() body: unknown, @Req() req: Request) { return this.auth.register(parseRegister(body), correlationId(req)); }

  @Post('verify-email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verificar email' })
  @ApiBody({ schema: { type: 'object', required: ['token'], properties: { token: { type: 'string', example: 'cd4749f6-8518-4e59-bd6e-27c2ab5132a1' } } } })
  @ApiResponse({ status: 200, description: 'Email verificado', schema: messageSchema })
  @ApiResponse({ status: 400, description: 'TOKEN_INVALID o TOKEN_EXPIRED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'TOO_MANY_REQUESTS', schema: errorSchema })
  verifyEmail(@Body() body: unknown, @Req() req: Request) { return this.auth.verifyEmail(parseVerifyEmail(body).token, correlationId(req)); }

  @Post('verify-email/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reenviar verificación' })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: emailProperty } } })
  @ApiResponse({ status: 200, description: 'Solicitud recibida', schema: messageSchema })
  @ApiResponse({ status: 400, description: 'EMAIL_ALREADY_VERIFIED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'TOO_MANY_REQUESTS', schema: errorSchema })
  resend(@Body() body: unknown, @Req() req: Request) { return this.auth.resendVerification(parseResendVerification(body).email, correlationId(req)); }
}
