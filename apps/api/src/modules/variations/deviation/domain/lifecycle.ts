/**
 * What may happen to a deviation in each status (design variations-and-deviations §5.4). Pure: the
 * services ask it, and the database refuses the same changes again.
 */
import type { DeviationDecision, DeviationStatus } from './types.js';

export type DeviationAction =
  'edit' | 'withdraw' | 'supersede' | 'start_assessment' | 'convert_to_variation' | 'close';

const ACTIONS: Readonly<Record<DeviationStatus, readonly DeviationAction[]>> = {
  raised: ['edit', 'withdraw', 'supersede', 'start_assessment'],
  under_assessment: [],
  awaiting_owner: [],
  accepted: ['convert_to_variation', 'close'],
  rejected: ['close'],
  ratified_as_variation: ['close'],
  closed: [],
  withdrawn: [],
  superseded: [],
};

export const deviationActionsOf = (status: DeviationStatus): readonly DeviationAction[] =>
  ACTIONS[status];

export interface ClosingFacts {
  readonly decision: DeviationDecision | null;
  readonly sourceKind: string;
  readonly hasCost: boolean;
  readonly hasVariation: boolean;
  /** Why an accepted change with a price leaves the contract as it was. */
  readonly noAdjustmentReason: string | null;
  /** The conditions of an acceptance were met. */
  readonly conditionsMet: boolean;
}

export type ClosingBlock = 'cost_unresolved' | 'conditions_open' | 'sample_mismatch_unresolved';

/** Why a deviation may not be closed yet, or `null` when it may. */
export function closingBlock(facts: ClosingFacts): ClosingBlock | null {
  const { decision } = facts;
  const accepted = decision === 'accepted' || decision === 'accepted_with_conditions';
  // R-DEV-5: a mismatch with an approved sample is never closed by doing nothing. Its other way
  // out, a linked non-conformance report, waits for the quality module's reports.
  if (facts.sourceKind === 'sample_mismatch' && decision !== 'accepted_with_conditions') {
    return 'sample_mismatch_unresolved';
  }
  if (decision === 'accepted_with_conditions' && !facts.conditionsMet) return 'conditions_open';
  if (accepted && facts.hasCost && !facts.hasVariation && facts.noAdjustmentReason === null) {
    return 'cost_unresolved';
  }
  return null;
}
