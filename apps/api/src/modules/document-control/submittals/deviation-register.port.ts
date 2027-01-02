import type { DeviationSeverity } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/**
 * A departure from the specification that a reviewer flagged, handed to the register of deviations.
 * The variations module owns the register (`docs/design/variations-and-deviations.md` §9.3, M13).
 * No words and no amount cross: both stay on the comment.
 */
export interface DeviationRaise {
  readonly sourceKind: 'submittal_review';
  readonly sourceRecordId: string;
  readonly sourceRevisionNo: number;
  readonly specSectionRef?: string;
  readonly severity: DeviationSeverity;
}

export interface DeviationRegister {
  /**
   * Called in the decision's transaction, once for each flagged comment it seals. A throw rolls the
   * decision back. The register answers the same departure with the record it already has.
   */
  raise(
    tx: TenantTransaction,
    deviation: DeviationRaise,
  ): Promise<{ readonly deviationId: string; readonly created: boolean } | null>;
}

export const DEVIATION_REGISTER = Symbol('DEVIATION_REGISTER');

/** Until the register exists nothing is raised: the flag stays on the comment. */
export const noDeviationRegister: DeviationRegister = {
  raise: () => Promise.resolve(null),
};
