import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { Environment } from '../../../config/env';
import { CurrentClient, type ClientPayload } from '../decorators/current-client.decorator';
import { GuestIdParam } from '../decorators/guest-id.decorator';
import { SessionGuard } from './guards/session.guard';
import { OriginGuard } from './guards/origin.guard';
import { correlationId } from '../../../common/correlation';
import { AuthService } from './auth.service';
import { parseForgotPassword, parseLogin, parseRegister, parseResetPassword, parseResendVerification, parseVerifyEmail } from './dto/auth.dto';
import { GoogleCallbackGuard } from './strategies/google.strategy';
import { randomBytes } from 'node:crypto';

const messageSchema = (example: string) => ({ type: 'object' as const, required: ['message'], properties: { message: { type: 'string' as const, example } } });
const errorSchema = (...codes: string[]) => ({ type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, enum: codes, example: codes[0] }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } });
const errorContent = (errors: Record<string, string>) => ({ 'application/json': { schema: errorSchema(...Object.keys(errors)), examples: Object.fromEntries(Object.entries(errors).map(([code, message]) => [code, { value: { code, message, correlationId: 'ejemplo-correlacion' } }])) } });
const emailProperty = { type: 'string' as const, format: 'email', example: 'cliente@example.com' };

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
  @ApiResponse({ status: 401, description: 'INVALID_CREDENTIALS', schema: errorSchema('INVALID_CREDENTIALS') })
  @ApiResponse({ status: 403, description: 'EMAIL_NOT_VERIFIED or ORIGIN_NOT_ALLOWED', schema: errorSchema('EMAIL_NOT_VERIFIED', 'ORIGIN_NOT_ALLOWED') })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'ACCOUNT_LOCKED', schema: errorSchema('ACCOUNT_LOCKED') })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response, @GuestIdParam() guestId?: string) {
    const result = await this.auth.login(parseLogin(body), guestId, correlationId(req));
    this.cookies(res, result);
    return result.profile;
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Renovar sesión' })
  @ApiResponse({ status: 200, description: 'Cookies rotadas', schema: { type: 'object', properties: { ok: { type: 'boolean', example: true } } } })
  @ApiResponse({ status: 401, description: 'TOKEN_EXPIRED', schema: errorSchema('TOKEN_EXPIRED') })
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
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema('UNAUTHORIZED') })
  async logout(@CurrentClient() client: ClientPayload, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(client.id, client.sessionId); this.cookies(res); return result;
  }

  @Post('logout-all')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: 'Cerrar todas las sesiones' })
  @ApiResponse({ status: 200, description: 'Sesiones cerradas', schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', example: true } } } })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema('UNAUTHORIZED') })
  async logoutAll(@CurrentClient() client: ClientPayload, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(client.id); this.cookies(res); return result;
  }

  @Post('register')
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_REGISTER_LIMIT || 10), ttl: () => Number(process.env.THROTTLE_TTL || 60) * 1000 } })
  @ApiBody({ schema: { type: 'object', required: ['firstName', 'lastName', 'email', 'password', 'acceptTerms'], properties: { firstName: { type: 'string', minLength: 1, maxLength: 60, example: 'Ana' }, lastName: { type: 'string', minLength: 1, maxLength: 60, example: 'López' }, email: { type: 'string', format: 'email', example: 'ana@example.com' }, password: { type: 'string', minLength: 8, format: 'password' }, acceptTerms: { type: 'boolean', enum: [true] }, newsletter: { type: 'boolean', default: false } } } })
  @ApiResponse({ status: 201, description: 'Cuenta creada', schema: messageSchema('Verificá tu email para activar la cuenta') })
  @ApiResponse({ status: 409, description: 'EMAIL_TAKEN', schema: errorSchema('EMAIL_TAKEN') })
  @ApiResponse({ status: 422, description: 'WEAK_PASSWORD, TERMS_REQUIRED o VALIDATION_ERROR', content: errorContent({ WEAK_PASSWORD: 'La contraseña es demasiado débil', TERMS_REQUIRED: 'Aceptá los términos y condiciones', VALIDATION_ERROR: 'Revisá los campos ingresados' }) })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  register(@Body() body: unknown, @Req() request: Request) { return this.auth.register(parseRegister(body), correlationId(request)); }

  @Post('verify-email')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['token'], properties: { token: { type: 'string', example: 'token-de-verificacion' } } } })
  @ApiResponse({ status: 200, description: 'Email verificado', schema: messageSchema('Email verificado') })
  @ApiResponse({ status: 400, description: 'TOKEN_INVALID o TOKEN_EXPIRED', content: errorContent({ TOKEN_INVALID: 'El token no es válido', TOKEN_EXPIRED: 'El token venció o ya fue usado' }) })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  verify(@Body() body: unknown, @Req() request: Request) { return this.auth.verifyEmail(parseVerifyEmail(body).token, correlationId(request)); }

  @Post('verify-email/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email', example: 'ana@example.com' } } } })
  @ApiResponse({ status: 200, description: 'Solicitud aceptada', schema: messageSchema('Si la dirección es válida, recibirás un nuevo email') })
  @ApiResponse({ status: 400, description: 'EMAIL_ALREADY_VERIFIED', schema: errorSchema('EMAIL_ALREADY_VERIFIED') })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  resend(@Body() body: unknown, @Req() request: Request) { return this.auth.resendVerification(parseResendVerification(body).email, correlationId(request)); }

  @Get('google')
  @ApiOperation({ summary: 'Iniciar OAuth con Google' })
  @ApiResponse({ status: 302, description: 'Redirección a Google' })
  google(@Req() request: Request, @Res({ passthrough: false }) response: Response): void {
    const state = randomBytes(16).toString('hex');
    response.cookie('google_oauth_state', state, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/auth/google/callback',
      maxAge: 600_000,
    });
    const params = new URLSearchParams({
      client_id: this.config.get('GOOGLE_CLIENT_ID', { infer: true }),
      redirect_uri: this.config.get('GOOGLE_CALLBACK_URL', { infer: true }),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }

  @Get('google/callback')
  @UseGuards(GoogleCallbackGuard)
  @ApiOperation({ summary: 'Completar OAuth con Google' })
  @ApiResponse({ status: 302, description: 'Redirección al frontend con sesión establecida' })
  async googleCallback(@Req() request: Request, @Res({ passthrough: false }) response: Response, @GuestIdParam() guestId?: string) {
    const profile = request.user as { id: string; displayName?: string; name?: { givenName?: string; familyName?: string }; emails?: Array<{ value: string }>; _json?: { email_verified?: boolean } };
    const result = await this.auth.googleLogin(profile, guestId, correlationId(request));
    this.cookies(response, result);
    return response.redirect(this.config.get('FRONTEND_URL', { infer: true }));
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: emailProperty } } })
  @ApiResponse({ status: 200, description: 'Solicitud aceptada', schema: messageSchema('Si la dirección es válida, recibirás un email') })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  forgotPassword(@Body() body: unknown, @Req() request: Request) {
    return this.auth.forgotPassword(parseForgotPassword(body).email, correlationId(request));
  }

  @Post('reset-password')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['token', 'newPassword'], properties: { token: { type: 'string' }, newPassword: { type: 'string', minLength: 8, format: 'password' } } } })
  @ApiResponse({ status: 200, description: 'Contraseña cambiada', schema: messageSchema('Contraseña actualizada') })
  @ApiResponse({ status: 400, description: 'TOKEN_EXPIRED', schema: errorSchema('TOKEN_EXPIRED') })
  @ApiResponse({ status: 422, description: 'WEAK_PASSWORD o VALIDATION_ERROR', content: errorContent({ WEAK_PASSWORD: 'La contraseña es demasiado débil', VALIDATION_ERROR: 'Datos inválidos' }) })
  resetPassword(@Body() body: unknown, @Req() request: Request) {
    return this.auth.resetPassword(parseResetPassword(body), correlationId(request));
  }
}
