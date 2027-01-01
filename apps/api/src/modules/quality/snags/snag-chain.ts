import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../ensure-chain.js';

export const SNAG_TEMPLATE_KEY = '04.snag';

const passOrReturn = (permission: 'snag:verify' | 'snag:close') => [
  { outcome: 'approved', permission },
  { outcome: 'revise_and_resubmit', permission },
];

/** Repair, then the contractor's check, then the consultant's acceptance (design 04 §4.1). */
export const DEFAULT_SNAG_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'rectify',
        label: { en: 'Repair', ar: 'الإصلاح' },
        permission: 'snag:fix',
        outcomes: [{ outcome: 'approved', permission: 'snag:fix' }],
        assigneeRule: { kind: 'role', role: 'site_engineer' },
      },
    },
    {
      step: {
        key: 'verify',
        label: { en: 'Check of the repair', ar: 'التحقق من الإصلاح' },
        permission: 'snag:verify',
        constraints: { actorNot: ['step:rectify.actor'] },
        outcomes: passOrReturn('snag:verify'),
        assigneeRule: { kind: 'role', role: 'qa_qc_engineer' },
      },
    },
    {
      step: {
        key: 'accept',
        label: { en: 'Acceptance', ar: 'القبول' },
        permission: 'snag:close',
        constraints: { actorNot: ['step:rectify.actor'] },
        outcomes: passOrReturn('snag:close'),
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

export function ensureSnagChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  return ensureChain(tx, tenantId, {
    templateKey: SNAG_TEMPLATE_KEY,
    definition: DEFAULT_SNAG_CHAIN,
  });
}
