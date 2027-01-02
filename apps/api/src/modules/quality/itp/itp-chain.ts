import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../ensure-chain.js';

export const ITP_APPROVAL_TEMPLATE_KEY = '04.itp_approval';
export const ITP_APPROVAL_STEP = 'approvePlan';

/** The consultant approves the plan or returns it (design 04-itp §3). */
export const DEFAULT_ITP_APPROVAL_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: ITP_APPROVAL_STEP,
        label: { en: 'Approval of the inspection plan', ar: 'اعتماد خطة الفحص' },
        permission: 'itp:approve',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'itp:approve' },
          { outcome: 'revise_and_resubmit', permission: 'itp:approve' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
        sla: { due: { unit: 'working_days', amount: 5 }, reminders: [{ fraction: 0.6 }] },
      },
    },
  ],
} as const;

export function ensureItpChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  return ensureChain(tx, tenantId, {
    templateKey: ITP_APPROVAL_TEMPLATE_KEY,
    definition: DEFAULT_ITP_APPROVAL_CHAIN,
  });
}
