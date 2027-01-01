/**
 * The approval chain of a deviation (design variations §5.5, template `05.deviation`): the
 * consultant decides, and the owner after it where the database says the owner must. There is no
 * return: a refused change is `rejected`, and a new finding is raised.
 */
import type { DeviationStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../approval/ensure-chain.js';
import {
  ASSESSOR_ROLES,
  OWNER_ROLES,
  type ReviewerSearch,
} from '../approval/variation.reviewers.js';

export const DEVIATION_RECORD_TYPE = 'deviation';
export const DEVIATION_TEMPLATE_KEY = '05.deviation';

export const DEVIATION_STEPS = {
  assessment: 'consultantAssessment',
  owner: 'ownerApproval',
} as const;

/** Who takes a step, what they need, and the status of the register while it is open. */
export const DEVIATION_REVIEW: Readonly<
  Record<string, { roles: ReviewerSearch['roles']; need: Permission; status: DeviationStatus }>
> = {
  [DEVIATION_STEPS.assessment]: {
    roles: ASSESSOR_ROLES,
    need: 'deviation:approve',
    status: 'under_assessment',
  },
  [DEVIATION_STEPS.owner]: {
    roles: OWNER_ROLES,
    need: 'deviation:approve',
    status: 'awaiting_owner',
  },
};

const DECIDE = [
  { outcome: 'approved', permission: 'deviation:approve' },
  { outcome: 'rejected', permission: 'deviation:reject' },
] as const;

export const DEFAULT_DEVIATION_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  financial: false,
  stages: [
    {
      step: {
        key: DEVIATION_STEPS.assessment,
        label: { en: 'Consultant assessment', ar: 'تقييم الاستشاري' },
        permission: 'deviation:review',
        outcomes: DECIDE,
        assigneeRule: { kind: 'role', role: 'engineer' },
      },
    },
    {
      step: {
        key: DEVIATION_STEPS.owner,
        label: { en: 'Owner approval', ar: 'موافقة المالك' },
        permission: 'deviation:approve',
        when: { eq: ['facts.ownerRequired', true] },
        constraints: { actorNot: ['instance.submitter'] },
        signatureRequired: true,
        allowDeemed: false,
        outcomes: DECIDE,
        assigneeRule: { kind: 'role', role: 'employer' },
      },
    },
  ],
} as const;

export const ensureDeviationChain = (tx: TenantTransaction, tenantId: string): Promise<void> =>
  ensureChain(tx, tenantId, {
    templateKey: DEVIATION_TEMPLATE_KEY,
    definition: DEFAULT_DEVIATION_CHAIN,
  });
