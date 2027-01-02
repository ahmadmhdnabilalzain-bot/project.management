import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ensureChain } from '../ensure-chain.js';

export const WIR_TEMPLATE_KEY = '04.wir_inspection';

/** The step of an ordinary inspection, and the one that replaces it on a hold point. */
export const WIR_STEP = { inspect: 'inspect', release: 'release' } as const;

/**
 * One decision by the consultant (design 04 §4.1). On a hold point it releases the point and is
 * signed (design 04-itp §5). Who exactly is decided when the step opens.
 */
export const DEFAULT_WIR_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 2,
  stages: [
    {
      step: {
        key: WIR_STEP.inspect,
        label: { en: 'Inspection', ar: 'المعاينة' },
        permission: 'wir:inspect',
        when: { eq: ['facts.isHoldPoint', false] },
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
    {
      step: {
        key: WIR_STEP.release,
        label: { en: 'Hold point release', ar: 'فك نقطة الإيقاف' },
        permission: 'wir:release_hold',
        when: { eq: ['facts.isHoldPoint', true] },
        constraints: { actorNot: ['instance.submitter'] },
        signatureRequired: true,
        allowDeemed: false,
        outcomes: [
          { outcome: 'approved', permission: 'wir:release_hold' },
          { outcome: 'approved_with_comments', permission: 'wir:release_hold' },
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
