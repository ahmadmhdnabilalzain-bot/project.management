import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables of the payment claim tracker (`docs/design/payment-claim-tracker.md` section 1). */
export const tableClasses: AreaTableClasses = {
  payment_claim: 'GRT',
  payment_claim_amount: 'PRV',
  payment_claim_notice: 'GRT',
  payment_claim_step: 'GRT',
};
