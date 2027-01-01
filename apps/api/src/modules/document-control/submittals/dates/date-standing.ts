/**
 * Where the dates of a submittal stand and what one caller may do about them. Pure: the service
 * reads the rows, and everything that follows from them is decided here.
 */
import type { SubmittalDateAction } from '@pm/contracts';
import type { DateEvent, SentRevision } from './date.repository.js';

const SENT_BACK = new Set(['returned', 'rejected']);
/** A revision has far fewer date changes than this, so the versions of two never meet. */
const VERSIONS_PER_REVISION = 10_000;

export interface Standing {
  /** `If-Match`: grows with every change, and with every later revision. */
  readonly version: number;
  /** The date to send it again can still be moved. */
  readonly movable: boolean;
  readonly overdue: boolean;
  /** The request that waits for an answer. */
  readonly pending: DateEvent | null;
  readonly nextSeq: number;
}

export function standingOf(
  sent: SentRevision,
  events: readonly DateEvent[],
  { withdrawn, today }: { readonly withdrawn: boolean; readonly today: string },
): Standing {
  const own = events.filter((event) => event.revisionId === sent.id);
  const movable = !withdrawn && SENT_BACK.has(sent.state) && sent.resubmissionCurrent !== null;
  const last = own.filter((event) => event.kind !== 'review_due_set').at(-1);
  const nextSeq = Math.max(0, ...own.map((event) => event.seq)) + 1;
  return {
    version: sent.revisionNo * VERSIONS_PER_REVISION + nextSeq,
    movable,
    overdue: movable && sent.resubmissionCurrent < today,
    pending: movable && last?.kind === 'extension_requested' ? last : null,
    nextSeq,
  };
}

export function actionsFor(
  standing: Standing,
  caller: { readonly isSubmitter: boolean; readonly isReviewer: boolean },
): readonly SubmittalDateAction[] {
  if (!standing.movable) return [];
  const actions: SubmittalDateAction[] = [];
  if (caller.isSubmitter && standing.pending === null) actions.push('requestExtension');
  if (caller.isReviewer) {
    if (standing.pending !== null) actions.push('answerExtension');
    actions.push('setResubmitBy');
  }
  return actions;
}
