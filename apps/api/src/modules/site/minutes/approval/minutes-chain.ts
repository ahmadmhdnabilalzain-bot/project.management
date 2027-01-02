/** The approval of issued minutes (`03.mom_approval`, design 03 §4.2): the chair company approves. */
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../../../platform/workflow/ensure-chain.js';

export const MINUTES_APPROVAL_TEMPLATE_KEY = '03.mom_approval';
/** The one step, and the fact that keeps the person who issued out of it. */
export const MINUTES_APPROVAL_STEP = 'approve';

export const DEFAULT_MINUTES_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: MINUTES_APPROVAL_STEP,
        label: { en: 'Minutes approval', ar: 'اعتماد المحضر' },
        permission: 'minutes:approve',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [{ outcome: 'approved', permission: 'minutes:approve' }],
        // The module's resolver names the people; the rule only has to be a role of the catalogue.
        assigneeRule: { kind: 'role', role: 'project_manager' },
      },
    },
  ],
} as const;

export function ensureMinutesChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  return ensureChain(tx, tenantId, {
    templateKey: MINUTES_APPROVAL_TEMPLATE_KEY,
    definition: DEFAULT_MINUTES_CHAIN,
  });
}
