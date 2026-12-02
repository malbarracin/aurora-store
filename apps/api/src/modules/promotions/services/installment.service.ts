import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InstallmentPlanSchema } from '@aurora/contracts/promotions';
import type { InstallmentPlan } from '@aurora/contracts/promotions';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import { actorId, parseRequest } from './admin-support';
import { AuditService } from './audit.service';

function toPlan(row: { count: number; min_amount: number | null }): InstallmentPlan {
  return { count: row.count, min_amount: row.min_amount };
}

/** RN-16: los planes de cuotas sin interés los configura solo `admin`. */
function assertAdmin(user: AuthUser): void {
  if (user.role !== 'admin') throw new ForbiddenException('Solo un administrador puede configurar las cuotas');
}

/** Planes de cuotas sin interés: uno por cantidad de cuotas, con un monto mínimo opcional. */
@Injectable()
export class InstallmentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(): Promise<InstallmentPlan[]> {
    const rows = await this.prisma.installment.findMany({ orderBy: { count: 'asc' } });
    return rows.map(toPlan);
  }

  /** Crea el plan de esa cantidad de cuotas o cambia su monto mínimo. */
  async save(input: unknown, user: AuthUser): Promise<InstallmentPlan> {
    assertAdmin(user);
    const performedBy = actorId(user);
    const plan = parseRequest(InstallmentPlanSchema, input, 'Plan de cuotas inválido');
    const current = await this.prisma.installment.findUnique({ where: { count: plan.count } });

    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.installment.upsert({
        where: { count: plan.count },
        create: { count: plan.count, min_amount: plan.min_amount, created_by: performedBy },
        update: { min_amount: plan.min_amount },
      });
      await this.audit.record(tx, {
        entity_type: 'installment',
        entity_id: row.id,
        action: current ? 'update' : 'create',
        performed_by: performedBy,
        before: current ? toPlan(current) : null,
        after: toPlan(row),
      });
      return row;
    });
    return toPlan(saved);
  }

  async remove(count: number, user: AuthUser): Promise<void> {
    assertAdmin(user);
    const performedBy = actorId(user);
    const current = await this.prisma.installment.findUnique({ where: { count } });
    if (!current) throw new NotFoundException('Plan de cuotas no encontrado');

    await this.prisma.$transaction(async (tx) => {
      await tx.installment.delete({ where: { id: current.id } });
      await this.audit.record(tx, {
        entity_type: 'installment',
        entity_id: current.id,
        action: 'delete',
        performed_by: performedBy,
        before: toPlan(current),
      });
    });
  }
}
