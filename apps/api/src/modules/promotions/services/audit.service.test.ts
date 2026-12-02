import { describe, expect, it, vi } from 'vitest';
import { AuditService, auditDiff } from './audit.service';

describe('auditDiff', () => {
  it('registra el alta, la baja y solo los campos que cambiaron', () => {
    expect(auditDiff(null, { value: 3000 })).toEqual({ created: { value: 3000 } });
    expect(auditDiff({ value: 3000 }, null)).toEqual({ deleted: { value: 3000 } });
    expect(auditDiff({ value: 3000, scope: 'category' }, { value: 4000, scope: 'category' })).toEqual({
      changes: { value: { from: 3000, to: 4000 } },
    });
  });
});

describe('AuditService', () => {
  it('persiste el cambio en PromotionAuditLog dentro de la transacción', async () => {
    const create = vi.fn(async () => ({ id: 'log-1' }));
    const service = new AuditService();
    await service.record({ promotionAuditLog: { create } }, {
      entity_type: 'discount',
      entity_id: '00000000-0000-4000-8000-000000000020',
      action: 'update',
      performed_by: '00000000-0000-4000-8000-0000000000ad',
      before: { value: 2000 },
      after: { value: 4000 },
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_type: 'discount',
        action: 'update',
        diff: { changes: { value: { from: 2000, to: 4000 } } },
      }),
    });
  });
});
