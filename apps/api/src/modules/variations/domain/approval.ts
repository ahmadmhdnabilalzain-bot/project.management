/**
 * Who reviews a variation and what each step of the chain means for its status (design §5.1 and
 * §5.5). Pure: the workflow handler writes what these say.
 */
import type { VariationStatus, WorkflowDecisionOutcome } from '@pm/contracts';

export const VARIATION_STEPS = {
  assessment: 'consultantAssessment',
  owner: 'ownerApproval',
} as const;
export type VariationStepKey = (typeof VARIATION_STEPS)[keyof typeof VARIATION_STEPS];

export interface ChainFacts {
  /** A consultant is named `engineer` or `pmc` on the contract and can sign in. */
  readonly engineerPresent: boolean;
  /** What the contract's approval policy says (`ownerRequired`). */
  readonly ownerRuleSays: boolean;
}

/** R-VAR-4: without a consultant the step is skipped, and then the owner always decides. */
export const ownerDecides = ({ engineerPresent, ownerRuleSays }: ChainFacts): boolean =>
  ownerRuleSays || !engineerPresent;

/** While one of these holds, a reviewer may lock and answer the record. */
export const REVIEW_STATUSES = [
  'under_assessment',
  'awaiting_owner',
] as const satisfies readonly VariationStatus[];

export const isInReview = (status: string): boolean =>
  (REVIEW_STATUSES as readonly string[]).includes(status);

/** The status of a variation while a step of this key is open. */
export function statusWhileOpen(stepKey: string): VariationStatus | undefined {
  if (stepKey === VARIATION_STEPS.assessment) return 'under_assessment';
  if (stepKey === VARIATION_STEPS.owner) return 'awaiting_owner';
  return undefined;
}

/** A cycle that ends in a return: the contractor may change it and send it again. */
export const statusWhenReturned = (
  outcome: Extract<WorkflowDecisionOutcome, 'revise_and_resubmit' | 'rejected'>,
): VariationStatus => (outcome === 'rejected' ? 'rejected' : 'returned');
