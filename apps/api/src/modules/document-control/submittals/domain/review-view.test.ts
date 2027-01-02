import { describe, expect, it } from 'vitest';
import {
  definitionSchema,
  flattenSteps,
  stepOutcomePermissions,
} from '../../../platform/workflow/domain/definition.js';
import { DEFAULT_SUBMITTAL_CHAIN, REVIEW_STEPS, type ReviewStepKey } from './review-chain.js';
import {
  reviewSheetsFor,
  stampedFilesFor,
  reviewStepsFor,
  type ReviewStepRecord,
  type ReviewViewer,
} from './review-view.js';
import type { SubmittalState } from './submittal-state.js';

const CONTRACTOR = '0c000000-0000-4000-8000-000000000001';
const CONSULTANT = '0c000000-0000-4000-8000-000000000002';
const CLIENT = '0c000000-0000-4000-8000-000000000003';
const REVIEWER = '0c000000-0000-4000-8000-00000000000a';
const PERMISSION = 'submittal:review';

const step = (change: Partial<ReviewStepRecord> = {}): ReviewStepRecord => ({
  stepId: '0c000000-0000-4000-8000-0000000000f1',
  instanceId: '0c000000-0000-4000-8000-0000000000f2',
  stepKey: 'consultantReview',
  stageIndex: 1,
  status: 'decided',
  organisationId: CONSULTANT,
  organisationName: 'Consultant',
  outcome: 'revise_and_resubmit',
  codeLetter: 'C',
  openedAt: new Date('2026-12-01T08:00:00Z'),
  dueAt: null,
  decidedAt: new Date('2026-12-02T08:00:00Z'),
  rowVersion: 2,
  candidateUserIds: [REVIEWER],
  submitterIds: [],
  submitterId: '0c000000-0000-4000-8000-00000000000b',
  signatureRequired: false,
  signatureMinAcr: undefined,
  permission: 'submittal:review',
  questionsLeft: 0,
  awaitingSince: null,
  submitterOrganisationId: 'contractor',
  clarifications: [],
  outcomePermissions: new Map([
    ['approved', PERMISSION],
    ['rejected', PERMISSION],
  ]),
  comment: 'Resubmit with a test report.',
  ...change,
});

const viewer = (orgId: string, change: Partial<ReviewViewer> = {}): ReviewViewer => ({
  orgId,
  userId: REVIEWER,
  may: () => true,
  ...change,
});

const resultOf = (seen: ReturnType<typeof reviewStepsFor>) =>
  seen.map(({ outcome, outcomeCode, comment }) => ({ outcome, outcomeCode, comment }));
const HIDDEN = [{ outcome: null, outcomeCode: null, comment: null }];
const SHOWN = [
  { outcome: 'revise_and_resubmit', outcomeCode: 'C', comment: 'Resubmit with a test report.' },
];

describe('reviewStepsFor', () => {
  it.each([CONTRACTOR, CLIENT])(
    'hides an outcome from company %s while the round is open, but not the wait',
    (orgId) => {
      const seen = reviewStepsFor([step()], viewer(orgId), {
        state: 'in_review',
        contributorIds: [],
      });

      expect(resultOf(seen)).toEqual(HIDDEN);
      expect(seen[0]).toMatchObject({
        organisationName: 'Consultant',
        openedAt: '2026-12-01T08:00:00.000Z',
        status: 'decided',
      });
    },
  );

  it('shows the deciding company its own outcome at once', () => {
    const round = { state: 'in_review', contributorIds: [] } as const;

    expect(resultOf(reviewStepsFor([step()], viewer(CONSULTANT), round))).toEqual(SHOWN);
  });

  it.each(['returned', 'rejected', 'approved', 'approved_with_comments', 'withdrawn'] as const)(
    'shows everybody the outcome once the submittal is %s',
    (state) => {
      const seen = reviewStepsFor([step()], viewer(CLIENT), { state, contributorIds: [] });

      expect(resultOf(seen)).toEqual(SHOWN);
    },
  );

  it('never shows the contractor’s internal check outside the contractor', () => {
    const check = step({ stepKey: 'contractorCheck', organisationId: CONTRACTOR });
    const round = { state: 'returned', contributorIds: [] } as const;

    expect(resultOf(reviewStepsFor([check], viewer(CONSULTANT), round))).toEqual(HIDDEN);
    expect(resultOf(reviewStepsFor([check], viewer(CONTRACTOR), round))).toEqual(SHOWN);
  });

  const open = step({ status: 'open', outcome: null, codeLetter: null, decidedAt: null });
  const round = { state: 'in_review', contributorIds: [] } as const;

  it('offers the allowed outcomes to a candidate, and says which need a comment', () => {
    const [seen] = reviewStepsFor([open], viewer(CONSULTANT), round);

    expect(seen?.choices).toEqual([
      { outcome: 'approved', outcomeCode: 'A', commentRequired: false },
      { outcome: 'rejected', outcomeCode: 'D', commentRequired: true },
    ]);
  });

  it.each([
    ['another company', open, viewer(CONTRACTOR), round],
    ['someone not asked', open, viewer(CONSULTANT, { userId: CLIENT }), round],
    ['someone without the right', open, viewer(CONSULTANT, { may: () => false }), round],
    ['its sender', { ...open, submitterIds: [REVIEWER] }, viewer(CONSULTANT), round],
    ['who prepared it', open, viewer(CONSULTANT), { ...round, contributorIds: [REVIEWER] }],
    ['anybody once decided', step(), viewer(CONSULTANT), round],
  ])('offers nothing to %s', (_, record, who, at) => {
    expect(reviewStepsFor([record], who, at)[0]?.choices).toEqual([]);
  });
});

describe('the default review chain', () => {
  const steps = flattenSteps(definitionSchema.parse(DEFAULT_SUBMITTAL_CHAIN));
  const consultantStep = () => {
    const found = steps.find(({ step: one }) => one.key === 'consultantReview');
    if (found === undefined) throw new Error('The chain has no consultant step.');
    return found.step;
  };

  it('asks for the right to approve on A and B, and to reject on C and D', () => {
    expect(Object.fromEntries(stepOutcomePermissions(consultantStep()))).toEqual({
      approved: 'submittal:approve',
      approved_with_comments: 'submittal:approve',
      revise_and_resubmit: 'submittal:reject',
      rejected: 'submittal:reject',
    });
  });

  it('counts as a reviewer whoever holds a right that one of the outcomes needs', () => {
    for (const { step: one } of steps) {
      expect(new Set(REVIEW_STEPS[one.key as ReviewStepKey].decidedWith)).toEqual(
        new Set(stepOutcomePermissions(one).values()),
      );
    }
  });

  it('offers no choice to somebody who may only comment', () => {
    const open = step({
      status: 'open',
      outcomePermissions: stepOutcomePermissions(consultantStep()),
    });

    const seen = reviewStepsFor(
      [open],
      viewer(CONSULTANT, { may: (permission) => permission === PERMISSION }),
      { state: 'in_review', contributorIds: [] },
    );

    expect(seen[0]?.choices).toEqual([]);
  });
});

describe('who is told of a review sheet', () => {
  const decided = {
    stepKey: 'consultantReview',
    stageIndex: 1,
    organisationId: 'consultant',
    status: 'decided' as const,
    outcome: 'approved',
  };
  const sheet = {
    template: 'review-sheet',
    sourceAttachmentId: null,
    revisionId: 'revision',
    revisionNo: 1,
    stepId: 'step',
    stepKey: 'consultantReview',
    stageIndex: 1,
    round: [decided],
    organisationId: 'consultant',
    organisationName: 'Consultant',
    jobStatus: 'succeeded' as const,
    jobId: 'job',
    requestedOrgId: 'consultant',
    asksByOrg: {},
    requestedAt: new Date('2026-12-23T08:00:00Z'),
    file: { attachmentId: 'file', filename: 'sheet.pdf' },
  };
  const listed = (orgId: string, revisionState: SubmittalState) =>
    reviewSheetsFor([{ ...sheet, revisionState }], orgId);

  it('keeps sheets and stamped files apart, each with the same readers', () => {
    const stamped = {
      ...sheet,
      template: 'review-stamp',
      sourceAttachmentId: 'drawing',
      revisionState: 'approved' as const,
    };
    expect(reviewSheetsFor([stamped], 'contractor')).toEqual([]);
    expect(stampedFilesFor([stamped], 'contractor')).toEqual([
      expect.objectContaining({ sourceAttachmentId: 'drawing', state: 'ready' }),
    ]);
    expect(stampedFilesFor([{ ...stamped, revisionState: 'in_review' }], 'contractor')).toEqual([]);
  });

  it('is the company that decided, at once', () => {
    expect(listed('consultant', 'in_review')).toHaveLength(1);
  });

  it.each([
    ['open', 1],
    ['decided', 1],
    ['cancelled', 0],
  ] as const)('is a later reviewer while its own step is %s', (status, sheets) => {
    const own = {
      stepKey: 'pmcReview',
      stageIndex: 2,
      organisationId: 'pmc',
      status,
      outcome: null,
    };
    const stored = { ...sheet, round: [decided, own], revisionState: 'in_review' as const };
    expect(reviewSheetsFor([stored], 'pmc')).toHaveLength(sheets);
    expect(reviewSheetsFor([stored], 'contractor')).toEqual([]);
  });

  it('is nobody else while the round is open', () => {
    expect(listed('contractor', 'in_review')).toEqual([]);
  });

  it.each(['approved', 'approved_with_comments', 'returned', 'rejected'] as const)(
    'is every holder once the round ended as %s',
    (state) => {
      expect(listed('contractor', state)).toEqual([
        {
          revisionId: 'revision',
          revisionNo: 1,
          stepId: 'step',
          organisationId: 'consultant',
          organisationName: 'Consultant',
          state: 'ready',
          file: sheet.file,
        },
      ]);
    },
  );

  it('of a round withdrawn mid-review stays with who decided it', () => {
    expect(listed('contractor', 'withdrawn')).toEqual([]);
    const round = [{ ...decided, outcome: 'rejected' }];
    const sentBack = { ...sheet, round, revisionState: 'withdrawn' as const };
    expect(reviewSheetsFor([sentBack], 'contractor')).toHaveLength(1);
  });

  it.each([
    ['queued', 'preparing'],
    ['running', 'preparing'],
    ['failed', 'failed'],
  ] as const)('says a %s job is %s', (jobStatus, state) => {
    const [told] = reviewSheetsFor(
      [{ ...sheet, jobStatus, file: null, revisionState: 'approved' }],
      'contractor',
    );
    expect(told?.state).toBe(state);
  });

  it('says a document is late once it has been in preparation too long, and only then', () => {
    const at = (minutes: number) => new Date(sheet.requestedAt.getTime() + minutes * 60_000);
    const stored = { ...sheet, revisionState: 'approved' as const, file: null };
    const told = (jobStatus: 'queued' | 'failed', minutes: number) =>
      reviewSheetsFor([{ ...stored, jobStatus }], 'consultant', at(minutes))[0];

    expect(told('queued', 4)).not.toHaveProperty('isLate');
    expect(told('queued', 6)).toMatchObject({ state: 'preparing', isLate: true });
    expect(told('failed', 6)).not.toHaveProperty('isLate');
  });
});

describe('what a stand-in is offered', () => {
  const open = step({
    status: 'open',
    outcome: null,
    codeLetter: null,
    outcomePermissions: new Map([
      ['approved', 'submittal:approve'],
      ['rejected', 'submittal:reject'],
    ]),
  });
  const choices = (record: ReviewStepRecord) =>
    reviewStepsFor([record], viewer(CONSULTANT), {
      state: 'in_review',
      contributorIds: [],
    }).flatMap((seen) => seen.choices.map((choice) => choice.outcome));

  it('is only what the person they stand in for may still record', () => {
    const lent = new Map([[REVIEWER, new Set(['submittal:approve'])]]);

    expect(choices({ ...open, standInMay: lent })).toEqual(['approved']);
  });

  it('does not narrow a person who is named themselves', () => {
    expect(choices({ ...open, standInMay: new Map() })).toEqual(['approved', 'rejected']);
  });
});
