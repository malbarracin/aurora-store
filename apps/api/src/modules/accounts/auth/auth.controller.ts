import { randomBytes } from 'node:crypto';
import { ArgumentsHost, Body, Catch, Controller, ExceptionFilter, Get, HttpCode, Inject, Post, Req, Res, UseFilters, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { Environment } from '../../../config/env';
import { correlationId } from '../../../common/correlation';
import { CurrentClient, type ClientPayload } from '../decorators/current-client.decorator';
import { GuestIdParam } from '../decorators/guest-id.decorator';
import { GoogleCallbackGuard } from './strategies/google.strategy';
import { OriginGuard } from './guards/origin.guard';
import { SessionGuard } from './guards/session.guard';
import { AuthService } from './auth.service';
import { parseForgotPassword, parseLogin, parseRegister, parseResetPassword, parseResendVerification, parseVerifyEmail } from './dto/auth.dto';

const messageSchema = (example: string) => ({ type: 'object' as const, required: ['message'], properties: { message: { type: 'string' as const, example } } });
const errorSchema = (...codes: string[]) => ({ type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, enum: codes, example: codes[0] }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } });

@Catch(ThrottlerException)
class ForgotPasswordThrottleFilter implements ExceptionFilter {
  catch(_exception: ThrottlerException, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    const response = host.switchToHttp().getResponse<Response>();
    const id = correlationId(request);
    response.setHeader('x-correlation-id', id);
    response.status(429).json({ code: 'RATE_LIMIT_EXCEEDED', message: 'Demasiadas solicitudes', correlationId: id });
  }
}

@ApiTags('accounts')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
  ) {}

  private cookies(res: Response, tokens?: { access: string; refresh: string }): void {
    const common = {
      httpOnly: true,
      secure: true,
      sameSite: 'lax' as const,
      domain: this.config.get('COOKIE_DOMAIN', { infer: true }) || undefined,
    };
    if (tokens) {
      res.cookie('access_token', tokens.access, { ...common, path: '/', maxAge: this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }) * 1000 });
      res.cookie('refresh_token', tokens.refresh, { ...common, path: '/auth/refresh', maxAge: this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true }) * 86_400_000 });
    } else {
      res.clearCookie('access_token', { ...common, path: '/' });
      res.clearCookie('refresh_token', { ...common, path: '/auth/refresh' });
    }
  }

  @Post('register')
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_REGISTER_LIMIT || 10), ttl: () => Number(process.env.THROTTLE_TTL || 60) * 1000 } })
  @ApiBody({ schema: { type: 'object', required: ['firstName', 'lastName', 'email', 'password', 'acceptTerms'], properties: { firstName: { type: 'string', minLength: 1, maxLength: 60 }, lastName: { type: 'string', minLength: 1, maxLength: 60 }, email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8, format: 'password' }, acceptTerms: { type: 'boolean', enum: [true] }, newsletter: { type: 'boolean', default: false } } } })
  @ApiResponse({ status: 201, description: 'Cuenta creada', schema: messageSchema('Verificá tu email para activar la cuenta') })
  @ApiResponse({ status: 409, description: 'Email registrado', schema: errorSchema('EMAIL_TAKEN') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('WEAK_PASSWORD', 'TERMS_REQUIRED', 'VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  register(@Body() body: unknown, @Req() request: Request) {
    return this.auth.register(parseRegister(body), correlationId(request));
  }

  @Post('verify-email')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } } })
  @ApiResponse({ status: 200, description: 'Email verificado', schema: messageSchema('Email verificado') })
  @ApiResponse({ status: 400, description: 'Token inválido o vencido', schema: errorSchema('TOKEN_INVALID', 'TOKEN_EXPIRED') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  verify(@Body() body: unknown, @Req() request: Request) {
    return this.auth.verifyEmail(parseVerifyEmail(body).token, correlationId(request));
  }

  @Post('verify-email/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } } })
  @ApiResponse({ status: 200, description: 'Solicitud aceptada', schema: messageSchema('Si la dirección es válida, recibirás un nuevo email') })
  @ApiResponse({ status: 400, description: 'Email ya verificado', schema: errorSchema('EMAIL_ALREADY_VERIFIED') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  resend(@Body() body: unknown, @Req() request: Request) {
    return this.auth.resendVerification(parseResendVerification(body).email, correlationId(request));
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(OriginGuard)
  @ApiOperation({ summary: 'Iniciar sesión' })
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', format: 'password' } } } })
  @ApiResponse({ status: 200, description: 'Perfil y cookies', schema: { type: 'object', required: ['id', 'firstName', 'lastName', 'email', 'isEmailVerified', 'createdAt'], properties: { id: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, email: { type: 'string', format: 'email' }, isEmailVerified: { type: 'boolean' }, createdAt: { type: 'string', format: 'date-time' }, dni: { type: 'string' }, phone: { type: 'string' }, birthDate: { type: 'string', format: 'date' } } } })
  @ApiResponse({ status: 401, description: 'Credenciales inválidas', schema: errorSchema('INVALID_CREDENTIALS') })
  @ApiResponse({ status: 403, description: 'Email no verificado u origen no permitido', schema: errorSchema('EMAIL_NOT_VERIFIED', 'ORIGIN_NOT_ALLOWED') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Cuenta bloqueada', schema: errorSchema('ACCOUNT_LOCKED') })
  async login(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response, @GuestIdParam() guestId?: string) {
    const result = await this.auth.login(parseLogin(body), guestId, correlationId(request));
    this.cookies(response, result);
    return result.profile;
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Renovar sesión' })
  @ApiResponse({ status: 200, description: 'Sesión renovada', schema: messageSchema('Sesión renovada') })
  @ApiResponse({ status: 401, description: 'Refresh token vencido o reutilizado', schema: errorSchema('TOKEN_EXPIRED') })
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    try {
      const result = await this.auth.refresh((request.cookies as Record<string, string> | undefined)?.refresh_token, correlationId(request));
      this.cookies(response, result);
      return { message: 'Sesión renovada' };
    } catch (cause) {
      this.cookies(response);
      throw cause;
    }
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiResponse({ status: 200, description: 'Sesión cerrada', schema: messageSchema('Sesión cerrada') })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response, @CurrentClient() client: ClientPayload) {
    await this.auth.logout(client.id, client.sessionId, correlationId(request));
    this.cookies(response);
    return { message: 'Sesión cerrada' };
  }

  @Post('logout-all')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiResponse({ status: 200, description: 'Todas las sesiones cerradas', schema: messageSchema('Todas las sesiones cerradas') })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  async logoutAll(@Req() request: Request, @Res({ passthrough: true }) response: Response, @CurrentClient() client: ClientPayload) {
    await this.auth.logout(client.id, undefined, correlationId(request));
    this.cookies(response);
    return { message: 'Todas las sesiones cerradas' };
  }

  @Get('google')
  @ApiResponse({ status: 302, description: 'Redirección a Google' })
  google(@Res({ passthrough: false }) response: Response): void {
    const state = randomBytes(16).toString('hex');
    response.cookie('google_oauth_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth/google/callback', maxAge: 600_000 });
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
  @ApiResponse({ status: 302, description: 'Redirección a la tienda con sesión o error OAuth' })
  @ApiResponse({ status: 400, description: 'Estado OAuth inválido', schema: errorSchema('OAUTH_STATE_INVALID') })
  async googleCallback(@Req() request: Request, @Res({ passthrough: false }) response: Response, @GuestIdParam() guestId?: string) {
    const profile = request.user as { id: string; displayName?: string; name?: { givenName?: string; familyName?: string }; emails?: Array<{ value: string }>; _json?: { email_verified?: boolean } };
    try {
      const result = await this.auth.googleLogin(profile, guestId, correlationId(request));
      this.cookies(response, result);
      return response.redirect(this.config.get('FRONTEND_URL', { infer: true }));
    } catch {
      return response.redirect(`${this.config.get('FRONTEND_URL', { infer: true }).replace(/\/$/, '')}?error=oauth_failed`);
    }
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @UseFilters(ForgotPasswordThrottleFilter)
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email', example: 'ana@example.com' } } } })
  @ApiResponse({ status: 200, description: 'Solicitud aceptada', schema: messageSchema('Si la dirección es válida, recibirás un email') })
  @ApiResponse({ status: 422, description: 'Datos inválidos', schema: errorSchema('VALIDATION_ERROR') })
  @ApiResponse({ status: 429, description: 'Demasiadas solicitudes', schema: errorSchema('RATE_LIMIT_EXCEEDED') })
  forgotPassword(@Body() body: unknown, @Req() request: Request) {
    return this.auth.forgotPassword(parseForgotPassword(body).email, correlationId(request));
  }

  @Post('reset-password')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['token', 'newPassword'], properties: { token: { type: 'string' }, newPassword: { type: 'string', format: 'password', minLength: 8 } } } })
  @ApiResponse({ status: 200, description: 'Contraseña actualizada', schema: messageSchema('Contraseña actualizada') })
  @ApiResponse({ status: 400, description: 'Token inválido, vencido o usado', schema: errorSchema('TOKEN_INVALID', 'TOKEN_EXPIRED') })
  @ApiResponse({ status: 422, description: 'Contraseña débil o datos inválidos', schema: errorSchema('WEAK_PASSWORD', 'VALIDATION_ERROR') })
  resetPassword(@Body() body: unknown, @Req() request: Request) {
    return this.auth.resetPassword(parseResetPassword(body), correlationId(request));
  }
}
