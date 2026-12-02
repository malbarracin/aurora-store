import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { correlationId } from '../../common/correlation';
import { AccountsService } from './accounts.service';

const messageSchema = { type: 'object' as const, required: ['message'], properties: { message: { type: 'string' as const, example: 'Email verificado' } } };
const errorSchema = { type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, example: 'VALIDATION_ERROR' }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } };

@ApiTags('accounts')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AccountsService) private readonly accounts: AccountsService) {}

  @Post('register')
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_REGISTER_LIMIT || 10), ttl: () => Number(process.env.THROTTLE_TTL || 60) * 1000 } })
  @ApiBody({ schema: { type: 'object', required: ['firstName', 'lastName', 'email', 'password', 'acceptTerms'], properties: { firstName: { type: 'string', minLength: 1, maxLength: 60, example: 'Ana' }, lastName: { type: 'string', minLength: 1, maxLength: 60, example: 'López' }, email: { type: 'string', format: 'email', example: 'ana@example.com' }, password: { type: 'string', minLength: 8, format: 'password' }, acceptTerms: { type: 'boolean', enum: [true] }, newsletter: { type: 'boolean', default: false } } } })
  @ApiResponse({ status: 201, description: 'Cuenta creada', schema: messageSchema })
  @ApiResponse({ status: 409, description: 'EMAIL_TAKEN', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'WEAK_PASSWORD, TERMS_REQUIRED o VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema })
  register(@Body() body: unknown, @Req() request: Request) { return this.accounts.register(body, correlationId(request)); }

  @Post('verify-email')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', required: ['token'], properties: { token: { type: 'string', example: 'token-de-verificacion' } } } })
  @ApiResponse({ status: 200, description: 'Email verificado', schema: messageSchema })
  @ApiResponse({ status: 400, description: 'TOKEN_INVALID o TOKEN_EXPIRED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  verify(@Body() body: unknown, @Req() request: Request) { return this.accounts.verify(body, correlationId(request)); }

  @Post('verify-email/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiBody({ schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email', example: 'ana@example.com' } } } })
  @ApiResponse({ status: 200, description: 'Solicitud aceptada', schema: messageSchema })
  @ApiResponse({ status: 400, description: 'EMAIL_ALREADY_VERIFIED', schema: errorSchema })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema })
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema })
  resend(@Body() body: unknown, @Req() request: Request) { return this.accounts.resend(body, correlationId(request)); }
}
