/** The rules of a work inspection request that need no database (design 04 §3.1). */
import type {
  ChecklistAnswer,
  InspectionStatus,
  SlotAction,
  SlotKind,
  WorkflowDecisionOutcome,
} from '@pm/contracts';

export const CLOSED_TO_EDITS: ReadonlySet<InspectionStatus> = new Set([
  'approved',
  'approved_with_comments',
  'rejected',
  'cancelled',
]);

export const hasResult = (status: InspectionStatus): boolean =>
  status === 'approved' || status === 'approved_with_comments' || status === 'rejected';

/** A new attempt follows a return or a rejection. */
export const takesNewAttempt = (status: InspectionStatus): boolean =>
  status === 'returned' || status === 'rejected';

export const isCancellable = (status: InspectionStatus): boolean =>
  status === 'draft' || status === 'submitted' || status === 'scheduled' || status === 'returned';

export interface Slot {
  readonly kind: SlotKind;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export const isValidSlot = (startsAt: Date, endsAt: Date, now: Date): boolean =>
  startsAt > now && endsAt > startsAt;

/** The agreed time of an attempt, if there is one. */
export const agreedSlot = (slots: readonly Slot[]): Slot | undefined =>
  slots.find((slot) => slot.kind === 'accepted' || slot.kind === 'confirmed');

export type BookingSide = 'requester' | 'inspector';

/**
 * Who may do what to a booking that is not agreed yet, told by its latest row (L-041): the
 * inspector accepts a requested time or proposes another; the requester confirms a proposal or
 * asks for another time.
 */
export function bookingAllows(action: SlotAction, latest: Slot | undefined): BookingSide | null {
  if (latest === undefined || agreedSlot([latest]) !== undefined) return null;
  switch (action) {
    case 'accept':
      return latest.kind === 'requested' ? 'inspector' : null;
    case 'propose':
      return latest.kind === 'requested' ? 'inspector' : null;
    case 'confirm':
      return latest.kind === 'proposed' ? 'requester' : null;
    case 'request':
      return latest.kind === 'proposed' ? 'requester' : null;
  }
}

export interface ItemAnswers {
  readonly itemKey: string;
  readonly mandatory: boolean;
  readonly answer: ChecklistAnswer;
}

/** R-7: the mandatory items nobody has answered. */
export const unanswered = (items: readonly ItemAnswers[]): string[] =>
  items
    .filter((item) => item.mandatory && item.answer === 'unanswered')
    .map((item) => item.itemKey);

/**
 * Whether a result may be recorded in this state: a return goes back an incomplete request before
 * or after a time is agreed; an approval or a rejection needs the inspection to be scheduled.
 */
export function outcomeAllowed(
  status: InspectionStatus,
  outcome: WorkflowDecisionOutcome,
): boolean {
  if (outcome === 'revise_and_resubmit') return status === 'submitted' || status === 'scheduled';
  return status === 'scheduled';
}
