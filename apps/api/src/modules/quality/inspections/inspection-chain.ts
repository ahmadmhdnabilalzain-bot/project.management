import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../../platform/workflow/ensure-chain.js';

export const WIR_TEMPLATE_KEY = '04.wir_inspection';

/** One inspection by the consultant (design 04 §4.1). Who exactly is decided when the step opens. */
export const DEFAULT_WIR_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'inspect',
        label: { en: 'Inspection', ar: 'المعاينة' },
        permission: 'wir:inspect',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'wir:approve' },
          { outcome: 'approved_with_comments', permission: 'wir:approve' },
          { outcome: 'revise_and_resubmit', permission: 'wir:inspect' },
          { outcome: 'rejected', permission: 'wir:reject' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

/** Gives a tenant the product's chain at its first submit, so it never fails for lack of set-up. */
export function ensureInspectionChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  return ensureChain(tx, tenantId, {
    templateKey: WIR_TEMPLATE_KEY,
    definition: DEFAULT_WIR_CHAIN,
  });
}
