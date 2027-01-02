import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../ensure-chain.js';
import { type InspectionKind, permissionOf } from './inspection.access.js';

const TEMPLATE_KEYS: Record<InspectionKind, string> = {
  work: '04.wir_inspection',
  material: '04.mir_inspection',
};
export const templateKeyOf = (kind: InspectionKind): string => TEMPLATE_KEYS[kind];

/** One inspection by the consultant (design 04 §4.1). Who exactly is decided when the step opens. */
export const inspectionChain = (kind: InspectionKind) => ({
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'inspect',
        label: { en: 'Inspection', ar: 'المعاينة' },
        permission: permissionOf('wir:inspect', kind),
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: permissionOf('wir:approve', kind) },
          { outcome: 'approved_with_comments', permission: permissionOf('wir:approve', kind) },
          { outcome: 'revise_and_resubmit', permission: permissionOf('wir:inspect', kind) },
          { outcome: 'rejected', permission: permissionOf('wir:reject', kind) },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
});

/** Gives a tenant the product's chain at its first submit, so it never fails for lack of set-up. */
export function ensureInspectionChain(
  tx: TenantTransaction,
  tenantId: string,
  kind: InspectionKind,
): Promise<void> {
  return ensureChain(tx, tenantId, {
    templateKey: templateKeyOf(kind),
    definition: inspectionChain(kind),
  });
}
