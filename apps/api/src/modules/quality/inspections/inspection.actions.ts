/** What a caller may do now: the same rules the writes apply, so a screen offers nothing else. */
import type { InspectionAction, InspectionOutcome, InspectionStatus } from '@pm/contracts';
import { INSPECTION_RESULTS } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import {
  bookingAllows,
  isCancellable,
  outcomeAllowed,
  isValidSlot,
  takesNewAttempt,
  type Slot,
} from './domain/rules.js';

export interface ActingOn {
  readonly status: InspectionStatus;
  readonly isRequester: boolean;
  readonly isInspector: boolean;
  /** The inspector may not agree a time they sent themselves. */
  readonly isSender: boolean;
  /** The place and the work package are fixed once a request has been sent. */
  readonly isFirstAttempt: boolean;
  readonly latestSlot: Slot | undefined;
  readonly now: Date;
  readonly may: (permission: Permission) => boolean;
}

export function actionsFor(on: ActingOn): InspectionAction[] {
  const { status, may, latestSlot } = on;
  const requester = on.isRequester;
  const edits = requester && may('wir:edit');
  const inspects = on.isInspector && may('wir:inspect');
  const books = (action: 'accept' | 'propose' | 'confirm' | 'request'): boolean => {
    if (status !== 'submitted') return false;
    // Agreeing takes the times as they stand, which the booking refuses once they have begun.
    const agrees = action === 'accept' || action === 'confirm';
    const isPast =
      latestSlot !== undefined && !isValidSlot(latestSlot.startsAt, latestSlot.endsAt, on.now);
    if (agrees && isPast) return false;
    const side = bookingAllows(action, latestSlot);
    return side === 'requester' ? edits : side === 'inspector' && inspects && !on.isSender;
  };
  const offered: Record<InspectionAction, boolean> = {
    edit: edits && status === 'draft',
    move: edits && status === 'draft' && on.isFirstAttempt,
    answer: (edits && status === 'draft') || (inspects && status === 'scheduled'),
    // The same sides and states as the upload admits (`inspection.files.ts`).
    attach:
      (edits && status === 'draft') ||
      (inspects && (status === 'submitted' || status === 'scheduled')),
    submit: requester && status === 'draft' && may('wir:submit'),
    accept: books('accept'),
    propose: books('propose'),
    confirm: books('confirm'),
    request: books('request'),
    cancel: edits && isCancellable(status),
    newAttempt: requester && takesNewAttempt(status) && may('wir:submit'),
    draftActions: inspects && status === 'scheduled',
  };
  return (Object.keys(offered) as InspectionAction[]).filter((action) => offered[action]);
}

export const outcomesFor = (status: InspectionStatus): InspectionOutcome[] =>
  INSPECTION_RESULTS.filter((outcome) => outcomeAllowed(status, outcome));
