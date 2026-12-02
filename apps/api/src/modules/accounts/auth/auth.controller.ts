import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { correlationId } from '../../../common/correlation';
import { AuthService } from './auth.service';
import { parseRegister, parseResendVerification, parseVerifyEmail } from './dto/auth.dto';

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
}
