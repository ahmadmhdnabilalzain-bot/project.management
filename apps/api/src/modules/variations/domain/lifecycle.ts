/**
 * What may happen to a variation before approval exists (design §5.1). Pure: the services call it,
 * and the database refuses the same changes again.
 */
import type { VariationAction, VariationStatus } from '@pm/contracts';

/** Text, cause, time and price may change in these statuses and in no other. */
export const EDITABLE_STATUSES = [
  'draft',
  'notified',
  'returned',
  'rejected',
] as const satisfies readonly VariationStatus[];
export const PRICE_OPEN_STATUSES = EDITABLE_STATUSES;

/** The price row cannot change in these, so it is what the other side of the contract was given. */
export const PRICE_STATED_STATUSES = [
  'proposal_submitted',
  'under_assessment',
  'awaiting_owner',
  'approved',
] as const satisfies readonly VariationStatus[];

export const isPriceStated = (status: string): boolean =>
  (PRICE_STATED_STATUSES as readonly string[]).includes(status);

export const isEditable = (status: VariationStatus): boolean =>
  (EDITABLE_STATUSES as readonly VariationStatus[]).includes(status);

/** Sent back by a reviewer: the contractor changes it and sends it again, or gives it up. */
const ANSWERED = ['edit', 'submit', 'withdraw'] as const satisfies readonly VariationAction[];
/** Whether a recall is still open is the engine's to say: no step may have decided. */
const IN_REVIEW = ['recall', 'withdraw'] as const satisfies readonly VariationAction[];

const ACTIONS: Readonly<Record<VariationStatus, readonly VariationAction[]>> = {
  draft: ['edit', 'serve_early_warning', 'submit', 'withdraw'],
  notified: ANSWERED,
  proposal_submitted: IN_REVIEW,
  under_assessment: IN_REVIEW,
  awaiting_owner: ['withdraw'],
  approved: [],
  returned: ANSWERED,
  rejected: ANSWERED,
  withdrawn: [],
};

/**
 * An early warning comes before the first submission. A recalled draft was submitted once: the
 * other side may have read its price then, so no warning follows it.
 */
export const actionsOf = (
  status: VariationStatus,
  { submittedAt }: { readonly submittedAt: Date | null },
): readonly VariationAction[] =>
  submittedAt === null
    ? ACTIONS[status]
    : ACTIONS[status].filter((action) => action !== 'serve_early_warning');

export interface ProposalFacts {
  readonly hasCost: boolean;
  readonly quoted: boolean;
  readonly valuationBasis: string | null;
  readonly timeEffectDaysClaimed: number | null;
  readonly affectsCompletion: boolean;
}

/**
 * A proposal with cost has its quotation and how it was valued. One without says what it does to
 * the programme: days, or that completion is affected.
 */
export const isProposalComplete = (facts: ProposalFacts): boolean =>
  facts.hasCost
    ? facts.quoted && facts.valuationBasis !== null
    : facts.timeEffectDaysClaimed !== null || facts.affectsCompletion;
