import { Body, Controller, Delete, Get, HttpCode, HttpException, Inject, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ChangeEmailSchema, ChangePasswordSchema, UpdateProfileSchema } from '@aurora/contracts/accounts';
import type { z } from 'zod';
import type { Environment } from '../../../config/env';
import { correlationId } from '../../../common/correlation';
import { CurrentClient, type ClientPayload } from '../decorators/current-client.decorator';
import { SessionGuard } from '../auth/guards/session.guard';
import { MeService } from './me.service';

const errorSchema = (...codes: string[]) => ({ type: 'object' as const, required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string' as const, enum: codes, example: codes[0] }, message: { type: 'string' as const }, correlationId: { type: 'string' as const }, details: { type: 'array' as const, items: { type: 'object' as const, properties: { field: { type: 'string' as const }, message: { type: 'string' as const } } } } } });
const messageSchema = (example: string) => ({ type: 'object' as const, required: ['message'], properties: { message: { type: 'string' as const, example } } });
const emailProperty = { type: 'string' as const, format: 'email', example: 'cliente@example.com' };
const profileSchema = { type: 'object' as const, required: ['id', 'firstName', 'lastName', 'email', 'isEmailVerified', 'createdAt'], properties: { id: { type: 'string' as const }, firstName: { type: 'string' as const }, lastName: { type: 'string' as const }, email: emailProperty, isEmailVerified: { type: 'boolean' as const }, createdAt: { type: 'string' as const, format: 'date-time' }, dni: { type: 'string' as const }, phone: { type: 'string' as const }, birthDate: { type: 'string' as const, format: 'date' } } };

/** Mismo límite que login y recuperación: frena la fuerza bruta de la contraseña actual y el envío de correos a terceros. */
const sensitiveLimit = { default: { limit: 5, ttl: 60_000 } };

function parse<T>(schema: z.ZodType<T>, input: unknown, weakPassword = false): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const password = (input as Record<string, unknown> | null)?.newPassword;
  if (weakPassword && typeof password === 'string' && password.length < 8) {
    throw new HttpException({ code: 'WEAK_PASSWORD', message: 'La contraseña es demasiado débil' }, 422);
  }
  const details = result.error.issues.map((issue) => ({ field: issue.path.join('.') || 'body', message: issue.message }));
  throw new HttpException({ code: 'VALIDATION_ERROR', message: 'Datos inválidos', details }, 422);
}

@ApiTags('accounts')
@Controller('me')
@UseGuards(SessionGuard)
export class MeController {
  constructor(
    @Inject(MeService) private readonly me: MeService,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
  ) {}

  private clearCookies(res: Response): void {
    const common = { httpOnly: true, secure: true, sameSite: 'lax' as const, domain: this.config.get('COOKIE_DOMAIN', { infer: true }) || undefined };
    res.clearCookie('access_token', { ...common, path: '/' });
    res.clearCookie('refresh_token', { ...common, path: '/auth/refresh' });
  }

  @Get()
  @ApiOperation({ summary: 'Obtener perfil autenticado' })
  @ApiResponse({ status: 200, description: 'Perfil del cliente', schema: profileSchema })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema('UNAUTHORIZED') })
  get(@CurrentClient() client: ClientPayload) { return this.me.get(client.id); }

  @Patch()
  @ApiOperation({ summary: 'Actualizar perfil autenticado' })
  @ApiBody({ schema: { type: 'object', properties: { firstName: { type: 'string', minLength: 1, maxLength: 60 }, lastName: { type: 'string', minLength: 1, maxLength: 60 }, dni: { type: 'string', pattern: '^\\d{7,8}$' }, phone: { type: 'string', pattern: '^\\+[1-9]\\d{1,14}$' }, birthDate: { type: 'string', format: 'date' } } } })
  @ApiResponse({ status: 200, description: 'Perfil actualizado', schema: profileSchema })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema('UNAUTHORIZED') })
  @ApiResponse({ status: 422, description: 'VALIDATION_ERROR', schema: errorSchema('VALIDATION_ERROR') })
  update(@CurrentClient() client: ClientPayload, @Body() body: unknown) {
    return this.me.update(client.id, parse(UpdateProfileSchema, body));
  }

  @Post('password')
  @HttpCode(200)
  @Throttle(sensitiveLimit)
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  @ApiOperation({ summary: 'Cambiar contraseña' })
  @ApiBody({ schema: { type: 'object', required: ['currentPassword', 'newPassword'], properties: { currentPassword: { type: 'string', format: 'password' }, newPassword: { type: 'string', minLength: 8, format: 'password' } } } })
  @ApiResponse({ status: 200, description: 'Contraseña actualizada', schema: messageSchema('Contraseña actualizada') })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED o INVALID_CREDENTIALS', schema: errorSchema('UNAUTHORIZED', 'INVALID_CREDENTIALS') })
  @ApiResponse({ status: 422, description: 'WEAK_PASSWORD o VALIDATION_ERROR', schema: errorSchema('WEAK_PASSWORD', 'VALIDATION_ERROR') })
  async changePassword(@CurrentClient() client: ClientPayload, @Body() body: unknown, @Req() request: Request) {
    await this.me.changePassword(client.id, client.sessionId, parse(ChangePasswordSchema, body, true), correlationId(request));
    return { message: 'Contraseña actualizada' };
  }

  @Post('email')
  @HttpCode(200)
  @Throttle(sensitiveLimit)
  @ApiResponse({ status: 429, description: 'Límite de solicitudes', schema: errorSchema('TOO_MANY_REQUESTS') })
  @ApiOperation({ summary: 'Solicitar cambio de email' })
  @ApiBody({ schema: { type: 'object', required: ['newEmail'], properties: { newEmail: { type: 'string', format: 'email' } } } })
  @ApiResponse({ status: 200, description: 'Cambio solicitado', schema: messageSchema('Verificá el nuevo email para confirmar el cambio') })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema('UNAUTHORIZED') })
  @ApiResponse({ status: 409, description: 'EMAIL_TAKEN', schema: errorSchema('EMAIL_TAKEN') })
  changeEmail(@CurrentClient() client: ClientPayload, @Body() body: unknown, @Req() request: Request) {
    return this.me.changeEmail(client.id, parse(ChangeEmailSchema, body), correlationId(request));
  }

  @Delete()
  @HttpCode(200)
  @ApiOperation({ summary: 'Anonimizar y desactivar cuenta' })
  @ApiResponse({ status: 200, description: 'Cuenta anonimizada', schema: messageSchema('Cuenta anonimizada') })
  @ApiResponse({ status: 401, description: 'UNAUTHORIZED', schema: errorSchema('UNAUTHORIZED') })
  async delete(@CurrentClient() client: ClientPayload, @Res({ passthrough: true }) res: Response, @Req() request: Request) {
    await this.me.delete(client.id, correlationId(request));
    this.clearCookies(res);
    return { message: 'Cuenta anonimizada' };
  }
}
