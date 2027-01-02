/** The one step of a subcontract variation (design §5.3, template `05.sub_variation`). */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../approval/ensure-chain.js';

export const SUBCONTRACT_VARIATION_RECORD_TYPE = 'subcontract_variation';
export const SUBCONTRACT_VARIATION_TEMPLATE_KEY = '05.sub_variation';
export const SUBCONTRACT_ASSESSMENT_STEP = 'mainContractorAssessment';

/**
 * A subcontractor has no login (L-061), so the main contractor sends for it and another of its own
 * people assesses: whoever sent it is never offered the step.
 */
export const DEFAULT_SUBCONTRACT_VARIATION_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  financial: true,
  stages: [
    {
      step: {
        key: SUBCONTRACT_ASSESSMENT_STEP,
        label: { en: 'Main contractor assessment', ar: 'تقييم المقاول الرئيسي' },
        permission: 'variation:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'variation:approve' },
          { outcome: 'revise_and_resubmit', permission: 'variation:review' },
          { outcome: 'rejected', permission: 'variation:approve' },
        ],
        assigneeRule: { kind: 'role', role: 'employer' },
      },
    },
  ],
} as const;

export const ensureSubcontractVariationChain = (
  tx: TenantTransaction,
  tenantId: string,
): Promise<void> =>
  ensureChain(tx, tenantId, {
    templateKey: SUBCONTRACT_VARIATION_TEMPLATE_KEY,
    definition: DEFAULT_SUBCONTRACT_VARIATION_CHAIN,
  });
