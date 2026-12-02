import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export type AuditEntity = 'discount' | 'campaign' | 'coupon' | 'flash_offer' | 'installment';
export type AuditAction = 'create' | 'update' | 'delete';
export type AuditSnapshot = Record<string, unknown>;

export interface AuditEntry {
  entity_type: AuditEntity;
  entity_id: string;
  action: AuditAction;
  performed_by: string;
  before?: AuditSnapshot | null;
  after?: AuditSnapshot | null;
}

type AuditClient = Pick<Prisma.TransactionClient, 'promotionAuditLog'>;
type PlainSnapshot = Record<string, Prisma.InputJsonValue | null>;

/** Copia serializable (fechas como texto ISO) para guardar en la columna JSON. */
function plain(snapshot: AuditSnapshot): PlainSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as PlainSnapshot;
}

/** Qué cambió: el registro entero al crear o borrar; al editar, solo los campos distintos con su antes y después. */
export function auditDiff(before: AuditSnapshot | null, after: AuditSnapshot | null): Prisma.InputJsonObject {
  if (before === null) return { created: plain(after ?? {}) };
  if (after === null) return { deleted: plain(before) };
  const previous = plain(before);
  const current = plain(after);
  const changes: Record<string, Prisma.InputJsonValue> = {};
  for (const field of new Set([...Object.keys(previous), ...Object.keys(current)])) {
    const from = previous[field] ?? null;
    const to = current[field] ?? null;
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[field] = { from, to };
  }
  return { changes };
}

/** RN-17: todo cambio de la gestión de promociones queda registrado (quién, cuándo, qué cambió). */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  /** Se llama dentro de la misma transacción que el cambio: si el cambio no se guarda, tampoco la auditoría. */
  async record(client: AuditClient, entry: AuditEntry): Promise<void> {
    await client.promotionAuditLog.create({
      data: {
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        action: entry.action,
        diff: auditDiff(entry.before ?? null, entry.after ?? null),
        performed_by: entry.performed_by,
      },
    });
    this.logger.log({
      msg: 'Cambio de promociones registrado',
      entity_type: entry.entity_type,
      entity_id: entry.entity_id,
      action: entry.action,
      performed_by: entry.performed_by,
    });
  }
}
