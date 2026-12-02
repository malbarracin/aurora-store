import { Body, Controller, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { correlationId } from '../../../common/correlation';
import { AuthService } from './auth.service';
import { parseLogin, parseRegister, parseResendVerification, parseVerifyEmail } from './dto/auth.dto';
import { CurrentClient, SessionGuard, type ClientPayload } from '../session';

const messageSchema = (example: string) => ({ type: 'object' as const, required: ['message'], properties: { message: { type: 'string' as const, example } } });
const errorSchema = (...codes: string[]) => ({ type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, enum: codes, example: codes[0] }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } });
const errorContent = (errors: Record<string, string>) => ({ 'application/json': { schema: errorSchema(...Object.keys(errors)), examples: Object.fromEntries(Object.entries(errors).map(([code, message]) => [code, { value: { code, message, correlationId: 'ejemplo-correlacion' } }])) } });

@ApiTags('accounts')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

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

  @Post('login')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', format: 'password' } } } })
  @ApiResponse({ status: 200, description: 'Sesión iniciada', schema: { type: 'object', required: ['id', 'firstName', 'lastName', 'email', 'isEmailVerified', 'createdAt'], properties: { id: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, email: { type: 'string', format: 'email' }, isEmailVerified: { type: 'boolean' }, dni: { type: 'string', maxLength: 8 }, phone: { type: 'string', maxLength: 20 }, birthDate: { type: 'string', format: 'date' }, createdAt: { type: 'string', format: 'date-time' } } } })
  @ApiResponse({ status: 401, description: 'Credenciales inválidas', schema: errorSchema('INVALID_CREDENTIALS') })
  @ApiResponse({ status: 403, description: 'Email no verificado', schema: errorSchema('EMAIL_NOT_VERIFIED') })
  @ApiResponse({ status: 429, description: 'Cuenta bloqueada', schema: errorSchema('ACCOUNT_LOCKED') })
  login(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.login(parseLogin(body), correlationId(request), request, response);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiResponse({ status: 200, description: 'Sesión renovada', schema: messageSchema('Sesión renovada') })
  @ApiResponse({ status: 401, description: 'Refresh token vencido o reutilizado', schema: errorSchema('TOKEN_EXPIRED') })
  refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.refresh(request, response, correlationId(request));
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiResponse({ status: 200, description: 'Sesión cerrada', schema: messageSchema('Sesión cerrada') })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  logout(@Req() request: Request, @Res({ passthrough: true }) response: Response, @CurrentClient() client: ClientPayload) {
    return this.auth.logout(request, response, client, correlationId(request));
  }

  @Post('logout-all')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiResponse({ status: 200, description: 'Todas las sesiones cerradas', schema: messageSchema('Todas las sesiones cerradas') })
  @ApiResponse({ status: 401, description: 'No autenticado', schema: errorSchema('UNAUTHORIZED') })
  logoutAll(@Req() request: Request, @Res({ passthrough: true }) response: Response, @CurrentClient() client: ClientPayload) {
    return this.auth.logoutAll(response, client, correlationId(request));
  }
}
