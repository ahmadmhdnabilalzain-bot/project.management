import type { SubmittalReviewStep } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { reviewStrip, type StripWords } from './review-steps';

const WORDS: StripWords = {
  draft: 'Draft',
  closed: 'Closed',
  unassigned: 'No company yet',
  date: (iso) => iso.slice(0, 10),
};
const NOW = new Date('2026-12-22T08:00:00Z');

const step = (over: Partial<SubmittalReviewStep>): SubmittalReviewStep => ({
  stepId: 'step',
  stepKey: 'review',
  stageIndex: 0,
  status: 'pending',
  organisationId: null,
  organisationName: null,
  outcome: null,
  outcomeCode: null,
  openedAt: null,
  dueAt: null,
  decidedAt: null,
  rowVersion: 1,
  signatureRequired: false,
  choices: [],
  ...over,
});

describe('the strip of a submittal', () => {
  it('has_only_the_draft_and_the_end_before_it_is_sent', () => {
    const strip = reviewStrip({ state: 'draft', reviewSteps: [] }, WORDS, NOW);
    expect(strip.map(({ name, state }) => [name, state])).toEqual([
      ['Draft', 'current'],
      ['Closed', 'waiting'],
    ]);
  });

  it('puts_the_steps_in_their_order_and_says_when_the_open_one_is_late', () => {
    const strip = reviewStrip(
      {
        state: 'in_review',
        reviewSteps: [
          step({ stepId: 'last', stageIndex: 2, organisationName: 'Client' }),
          step({
            stepId: 'open',
            stageIndex: 1,
            status: 'open',
            organisationName: 'Consultant',
            dueAt: '2026-12-20T08:00:00Z',
          }),
          step({
            stepId: 'done',
            status: 'decided',
            organisationName: 'Contractor',
            outcomeCode: 'A',
            decidedAt: '2026-12-06T08:00:00Z',
            dueAt: '2026-12-10T08:00:00Z',
          }),
          step({ stepId: 'skipped', stageIndex: 3, status: 'skipped' }),
        ],
      },
      WORDS,
      NOW,
    );
    expect(strip.map(({ id }) => id)).toEqual(['draft', 'done', 'open', 'last', 'closed']);
    expect(strip[1]).toEqual({
      id: 'done',
      name: 'Contractor',
      state: 'done',
      code: 'A',
      date: '2026-12-06',
    });
    expect(strip[2]).toMatchObject({ state: 'current', due: '2026-12-20', isOverdue: true });
  });

  it('marks_the_end_only_when_the_revision_shown_is_approved', () => {
    const strip = reviewStrip({ state: 'approved', reviewSteps: [] }, WORDS, NOW);
    expect(strip.at(-1)).toMatchObject({ name: 'Closed', state: 'current' });
  });

  it('does_not_close_the_strip_of_a_revision_drafted_over_an_approval', () => {
    const strip = reviewStrip({ state: 'draft', reviewSteps: [] }, WORDS, NOW);

    expect(strip.at(-1)).toMatchObject({ state: 'waiting' });
  });
});
