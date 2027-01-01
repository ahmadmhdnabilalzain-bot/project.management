/**
 * What may happen to a variation before approval exists (design §5.1). Pure: the services call it,
 * and the database refuses the same changes again.
 */
import type { VariationAction, VariationStatus } from '@pm/contracts';

/** Text, cause, time and price may change in these statuses and in no other. */
export const EDITABLE_STATUSES = [
  'draft',
  'notified',
] as const satisfies readonly VariationStatus[];
export const PRICE_OPEN_STATUSES = EDITABLE_STATUSES;

export const isEditable = (status: VariationStatus): boolean =>
  (EDITABLE_STATUSES as readonly VariationStatus[]).includes(status);

const ACTIONS: Readonly<Record<VariationStatus, readonly VariationAction[]>> = {
  draft: ['edit', 'serve_early_warning', 'submit', 'withdraw'],
  notified: ['edit', 'submit', 'withdraw'],
  proposal_submitted: ['withdraw'],
  withdrawn: [],
};

export const actionsOf = (status: VariationStatus): readonly VariationAction[] => ACTIONS[status];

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
