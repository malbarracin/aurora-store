import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { readAccessTokenCookie } from '../auth/access-token.cookie';
import type { AccountRole } from '../auth/roles.decorator';

export type AuthUser = {
  sub: string;
  role: AccountRole;
};

export type AuthenticatedRequest = Request & { user?: AuthUser };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(JwtService) private readonly jwt: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = readAccessTokenCookie(request);
    if (!token) {
      throw new UnauthorizedException('No autenticado');
    }

    try {
      const payload = await this.jwt.verifyAsync<{ sub?: string; role?: string }>(token);
      if (!payload.sub || typeof payload.role !== 'string') {
        throw new UnauthorizedException('Token inválido');
      }
      request.user = {
        sub: payload.sub,
        role: payload.role as AccountRole,
      };
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Token inválido');
    }
  }
}
