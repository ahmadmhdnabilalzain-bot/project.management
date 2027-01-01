import { describe, expect, it } from 'vitest';
import type { DateEvent, SentRevision } from './date.repository.js';
import { actionsFor, standingOf } from './date-standing.js';

const sent: SentRevision = {
  id: 'rev-1',
  tenantId: 'tenant-1',
  projectId: 'project-1',
  revisionNo: 1,
  state: 'returned',
  ownerOrgId: 'contractor',
  reviewFirst: '2026-11-10',
  reviewCurrent: '2026-11-10',
  resubmissionFirst: '2026-11-20',
  resubmissionCurrent: '2026-11-20',
  workflowInstanceId: null,
  workflowCycle: null,
};
const event = (seq: number, kind: DateEvent['kind'], revisionId = sent.id): DateEvent => ({
  revisionId,
  seq,
  kind,
  dateBefore: '2026-11-20',
  dateAfter: '2026-11-27',
  reason: 'why',
  byOrgId: 'contractor',
  organisationName: 'Contractor',
  at: new Date('2026-11-12T00:00:00Z'),
});
const open = { withdrawn: false, today: '2026-11-20' };

describe('where the dates of a submittal stand', () => {
  it('is overdue only after the day in force has ended', () => {
    expect(standingOf(sent, [], open).overdue).toBe(false);
    expect(standingOf(sent, [], { ...open, today: '2026-11-21' }).overdue).toBe(true);
  });

  it('has a request waiting until it is answered or the date is moved', () => {
    const asked = event(1, 'extension_requested');
    expect(standingOf(sent, [asked], open).pending).toBe(asked);
    for (const kind of ['extension_granted', 'extension_refused', 'resubmit_by_set'] as const) {
      expect(standingOf(sent, [asked, event(2, kind)], open).pending).toBeNull();
    }
    // A review date moved before the return is no answer.
    expect(standingOf(sent, [asked, event(2, 'review_due_set')], open).pending).toBe(asked);
  });

  it('counts its version over the changes of this revision and over later revisions', () => {
    const one = standingOf(sent, [event(1, 'extension_requested')], open).version;
    expect(one).toBeGreaterThan(standingOf(sent, [], open).version);
    expect(standingOf({ ...sent, revisionNo: 2 }, [], open).version).toBeGreaterThan(one);
    expect(standingOf(sent, [event(1, 'resubmit_by_set', 'rev-0')], open).nextSeq).toBe(1);
  });

  it.each([
    ['in review', { ...sent, state: 'in_review' }, open],
    ['withdrawn', sent, { ...open, withdrawn: true }],
    ['without a date', { ...sent, resubmissionCurrent: null }, open],
  ])('offers nothing on a submittal %s', (_what, revision, at) => {
    const standing = standingOf(revision, [], at);

    expect(actionsFor(standing, { isSubmitter: true, isReviewer: true })).toEqual([]);
    expect(standing.overdue).toBe(false);
  });

  it('offers each side its own actions', () => {
    const quiet = standingOf(sent, [], open);
    const asked = standingOf(sent, [event(1, 'extension_requested')], open);
    const submitter = { isSubmitter: true, isReviewer: false };
    const reviewer = { isSubmitter: false, isReviewer: true };

    expect(actionsFor(quiet, submitter)).toEqual(['requestExtension']);
    expect(actionsFor(quiet, reviewer)).toEqual(['setResubmitBy']);
    expect(actionsFor(asked, submitter)).toEqual([]);
    expect(actionsFor(asked, reviewer)).toEqual(['answerExtension', 'setResubmitBy']);
  });
});
