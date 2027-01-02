/** The approval chain of a variation (design §5.5, template `05.variation`). */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { VARIATION_STEPS } from '../domain/approval.js';
import { ensureChain } from './ensure-chain.js';

export const VARIATION_TEMPLATE_KEY = '05.variation';

/**
 * The consultant assesses, then the owner approves, every time: no variation is approved without a
 * signature, and a consultant, who reads no amount (L-086), approves none. Delegating within an
 * authority waits until a variation can be signed (`APPROVAL_DELEGATION_UNAVAILABLE`).
 * `stepUp` waits for a fresh sign-in check in the engine; the owner's signature is asked now, and
 * a decision without one is refused.
 */
export const DEFAULT_VARIATION_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 2,
  financial: true,
  stages: [
    {
      step: {
        key: VARIATION_STEPS.assessment,
        label: { en: 'Consultant assessment', ar: 'تقييم الاستشاري' },
        permission: 'variation:review',
        when: { eq: ['facts.engineerPresent', true] },
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'variation:approve' },
          { outcome: 'revise_and_resubmit', permission: 'variation:review' },
          { outcome: 'rejected', permission: 'variation:reject' },
        ],
        assigneeRule: { kind: 'role', role: 'engineer' },
      },
    },
    {
      step: {
        key: VARIATION_STEPS.owner,
        label: { en: 'Owner approval', ar: 'موافقة المالك' },
        permission: 'variation:approve',
        // Two signatures of judgement, two people: whoever assessed does not also approve.
        constraints: {
          actorNot: ['instance.submitter', `step:${VARIATION_STEPS.assessment}.actor`],
        },
        signatureRequired: true,
        allowDeemed: false,
        outcomes: [
          { outcome: 'approved', permission: 'variation:approve' },
          { outcome: 'revise_and_resubmit', permission: 'variation:approve' },
          { outcome: 'rejected', permission: 'variation:approve' },
        ],
        assigneeRule: { kind: 'role', role: 'employer' },
      },
    },
  ],
} as const;

/** Gives a tenant the product's chain at its first submit. */
export const ensureVariationChain = (tx: TenantTransaction, tenantId: string): Promise<void> =>
  ensureChain(tx, tenantId, {
    templateKey: VARIATION_TEMPLATE_KEY,
    definition: DEFAULT_VARIATION_CHAIN,
  });
