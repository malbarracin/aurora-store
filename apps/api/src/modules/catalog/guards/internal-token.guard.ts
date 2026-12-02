import { timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Environment } from '../../../config/env';

export const INTERNAL_TOKEN_HEADER = 'x-internal-token';

function secretsEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

@Injectable()
export class InternalTokenGuard implements CanActivate {
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers[INTERNAL_TOKEN_HEADER];
    const token = Array.isArray(header) ? header[0] : header;
    const expected = this.config.get('INTERNAL_API_SECRET', { infer: true });

    if (!token || !secretsEqual(token, expected)) {
      throw new UnauthorizedException('Invalid internal token');
    }

    return true;
  }
}
