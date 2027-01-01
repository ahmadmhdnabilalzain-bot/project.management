/**
 * The approval chain of a claim for time (design variations-and-deviations §6.2, template
 * `05.eot`): the consultant determines the days, then the owner accepts them and signs.
 */
import type { EotStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../approval/ensure-chain.js';
import {
  ASSESSOR_ROLES,
  OWNER_ROLES,
  type ReviewerSearch,
} from '../approval/variation.reviewers.js';

export const EOT_RECORD_TYPE = 'eot_claim';
export const EOT_TEMPLATE_KEY = '05.eot';

export const EOT_STEPS = {
  determination: 'consultantDetermination',
  owner: 'ownerAcceptance',
} as const;

/** Who takes a step, what they need, and the status of the claim while it is open. */
export const EOT_REVIEW: Readonly<
  Record<string, { roles: ReviewerSearch['roles']; need: Permission; status: EotStatus }>
> = {
  [EOT_STEPS.determination]: {
    roles: ASSESSOR_ROLES,
    need: 'eot_claim:review',
    status: 'under_assessment',
  },
  [EOT_STEPS.owner]: { roles: OWNER_ROLES, need: 'eot_claim:approve', status: 'awaiting_owner' },
};

export const DEFAULT_EOT_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  financial: false,
  stages: [
    {
      step: {
        key: EOT_STEPS.determination,
        label: { en: 'Consultant determination', ar: 'تقدير الاستشاري' },
        permission: 'eot_claim:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'eot_claim:approve' },
          { outcome: 'revise_and_resubmit', permission: 'eot_claim:review' },
          { outcome: 'rejected', permission: 'eot_claim:reject' },
        ],
        assigneeRule: { kind: 'role', role: 'engineer' },
      },
    },
    {
      step: {
        key: EOT_STEPS.owner,
        label: { en: 'Owner acceptance', ar: 'قبول المالك' },
        permission: 'eot_claim:approve',
        constraints: { actorNot: ['instance.submitter'] },
        signatureRequired: true,
        allowDeemed: false,
        outcomes: [
          { outcome: 'approved', permission: 'eot_claim:approve' },
          { outcome: 'rejected', permission: 'eot_claim:approve' },
        ],
        assigneeRule: { kind: 'role', role: 'employer' },
      },
    },
  ],
} as const;

export const ensureEotChain = (tx: TenantTransaction, tenantId: string): Promise<void> =>
  ensureChain(tx, tenantId, { templateKey: EOT_TEMPLATE_KEY, definition: DEFAULT_EOT_CHAIN });
