import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../../platform/workflow/ensure-chain.js';

export const NCR_CAPA_TEMPLATE_KEY = '04.ncr_capa';

/** The consultant accepts the root cause and action, or sends them back (design 04 §4.1). */
export const DEFAULT_NCR_CAPA_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'acceptCapa',
        label: { en: 'Acceptance of the action', ar: 'اعتماد الإجراء' },
        permission: 'ncr:accept_capa',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'ncr:accept_capa' },
          { outcome: 'revise_and_resubmit', permission: 'ncr:accept_capa' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

export function ensureNcrChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  return ensureChain(tx, tenantId, {
    templateKey: NCR_CAPA_TEMPLATE_KEY,
    definition: DEFAULT_NCR_CAPA_CHAIN,
  });
}
