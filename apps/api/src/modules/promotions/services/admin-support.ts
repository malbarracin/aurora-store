import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import type { ZodType } from 'zod';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface FieldIssue {
  path: string;
  message: string;
}

/** Error de dominio con código estable (`CAMPAIGN_ACTIVE`, `INVALID_HREF`…): el filtro global lo respeta. */
export function domainError(status: number, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

export function invalidData(issues: FieldIssue[], message = 'Datos inválidos'): BadRequestException {
  return new BadRequestException({ message, details: issues });
}

/** Valida lo que entra contra el contrato; si no cumple responde 400 con el campo y el motivo. */
export function parseRequest<T>(schema: ZodType<T>, input: unknown, message = 'Datos inválidos'): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw invalidData(
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      message,
    );
  }
  return result.data;
}

/** Id de quien hace el cambio; queda en `created_by` y en la auditoría. */
export function actorId(user: AuthUser): string {
  if (!UUID.test(user.sub)) throw new UnauthorizedException('Token inválido');
  return user.sub;
}

export function assertWindow(startsAt: Date, endsAt: Date | null, endField = 'ends_at'): void {
  if (endsAt !== null && endsAt <= startsAt) {
    throw invalidData([{ path: endField, message: 'tiene que ser posterior a starts_at' }]);
  }
}

export function toDateOrNull(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

interface CampaignState {
  status: 'upcoming' | 'active' | 'ended';
  starts_at: Date;
  ends_at: Date;
}

/** Una campaña corre si ya está activa o si sus fechas ya empezaron y todavía no se cerró. */
export function isCampaignRunning(campaign: CampaignState, now: Date): boolean {
  if (campaign.status === 'ended' || campaign.ends_at <= now) return false;
  return campaign.status === 'active' || campaign.starts_at <= now;
}

export function isCampaignOver(campaign: CampaignState, now: Date): boolean {
  return campaign.status === 'ended' || campaign.ends_at <= now;
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}
