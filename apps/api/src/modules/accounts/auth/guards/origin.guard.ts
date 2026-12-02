import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Environment } from '../../../../config/env';

@Injectable()
export class OriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const origin = request.headers.origin;

    // Allow non-browser clients that do not send Origin. Browser POST requests
    // always carry Origin and must match the configured frontend origins.
    if (typeof origin !== 'string' || origin.length === 0) return true;

    const allowed = this.config.get('CORS_ORIGINS', { infer: true })
      ?.split(',')
      .map((value) => value.trim())
      .filter(Boolean);

    if (!allowed || allowed.includes(origin)) return true;

    throw new ForbiddenException({
      code: 'ORIGIN_NOT_ALLOWED',
      message: 'Cross-origin request is not allowed',
    });
  }
}
