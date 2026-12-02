import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { correlationId } from '../../../common/correlation';
import { AuthService } from './auth.service';
import { parseRegister, parseResendVerification, parseVerifyEmail } from './dto/auth.dto';

const errorSchema: SchemaObject = { type: 'object', required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' }, message: { type: 'string' }, correlationId: { type: 'string' }, details: { type: 'object', additionalProperties: true } } };
const messageSchema: SchemaObject = { type: 'object', required: ['message'], properties: { message: { type: 'string', example: 'Email verificado' } } };
const emailProperty = { type: 'string', format: 'email', example: 'cliente@example.com' } as const;

@ApiTags('accounts')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_REGISTER_LIMIT || 10), ttl: () => Number(process.env.THROTTLE_TTL || 60) * 1000 } })
  @ApiOperation({ summary: 'Registrar una cuenta' })
  @ApiBody({ schema: { type: 'object', required: ['firstName', 'lastName', 'email', 'password', 'acceptTerms'], properties: { firstName: { type: 'string', minLength: 1, maxLength: 60, example: 'Ana' }, lastName: { type: 'string', minLength: 1, maxLength: 60, example: 'Pérez' }, email: emailProperty, password: { type: 'string', minLength: 8, format: 'password' }, acceptTerms: { type: 'boolean', enum: [true] }, newsletter: { type: 'boolean', default: false } } } })
  @ApiResponse({ status: 201, description: 'Cuenta creada', schema: messageSchema })
  @ApiResponse({ status: 409, description: 'EMAIL_TAKEN', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'WEAK_PASSWORD, TERMS_REQUIRED o VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema })
  register(@Body() body: unknown, @Req() req: Request) { return this.auth.register(parseRegister(body), correlationId(req)); }

  @Post('verify-email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verificar email' })
  @ApiBody({ schema: { type: 'object', required: ['token'], properties: { token: { type: 'string', example: 'cd4749f6-8518-4e59-bd6e-27c2ab5132a1' } } } })
  @ApiResponse({ status: 200, description: 'Email verificado', schema: messageSchema })
  @ApiResponse({ status: 400, description: 'TOKEN_INVALID o TOKEN_EXPIRED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema })
  verifyEmail(@Body() body: unknown, @Req() req: Request) { return this.auth.verifyEmail(parseVerifyEmail(body).token, correlationId(req)); }

  @Post('verify-email/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reenviar verificación' })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: emailProperty } } })
  @ApiResponse({ status: 200, description: 'Solicitud recibida', schema: messageSchema })
  @ApiResponse({ status: 400, description: 'EMAIL_ALREADY_VERIFIED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema })
  resend(@Body() body: unknown, @Req() req: Request) { return this.auth.resendVerification(parseResendVerification(body).email, correlationId(req)); }
}
