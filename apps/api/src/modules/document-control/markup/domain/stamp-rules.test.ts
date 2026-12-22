import { WORKFLOW_DECISION_OUTCOMES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  actionRequiredByDefault,
  checkStampForDecision,
  commentRefusal,
  stampStanding,
  STAMP_MAX_AGE_MS,
} from './stamp-rules.js';

const comment = (requiresAction: boolean) => ({ requiresAction });

describe('comments against the code', () => {
  it.each([
    ['approved', [], null],
    ['approved', [comment(false)], null],
    ['approved', [comment(false), comment(true)], 'action_comment_with_approval'],
    ['approved_with_comments', [], 'comment_required'],
    ['approved_with_comments', [comment(false)], null],
    ['revise_and_resubmit', [], 'comment_required'],
    ['revise_and_resubmit', [comment(true)], null],
    ['rejected', [], 'comment_required'],
    ['rejected', [comment(false)], null],
  ] as const)('%s with %j', (outcome, comments, refusal) => {
    expect(commentRefusal(outcome, comments)).toBe(refusal);
  });

  it('asks for an action by default on B and C only', () => {
    expect(WORKFLOW_DECISION_OUTCOMES.filter(actionRequiredByDefault)).toEqual([
      'approved_with_comments',
      'revise_and_resubmit',
    ]);
  });
});

describe('what a stamp may say', () => {
  it.each(WORKFLOW_DECISION_OUTCOMES)(
    'never says work may proceed on an open chain: %s',
    (code) => {
      expect(stampStanding(code, 'org-2')).toEqual({ workMayProceed: false, awaiting: 'org-2' });
    },
  );

  it.each([
    ['approved', true],
    ['approved_with_comments', true],
    ['revise_and_resubmit', false],
    ['rejected', false],
  ] as const)('on the last approval %s gives %s', (outcome, workMayProceed) => {
    expect(stampStanding(outcome, null)).toEqual({ workMayProceed, awaiting: null });
  });
});

describe('a stamp at the decision', () => {
  const appliedAt = new Date('2027-01-05T08:00:00Z');
  const stamp = {
    stepId: 'step-1',
    outcome: 'approved',
    appliedByUserId: 'user-1',
    appliedAt,
  } as const;
  const decision = {
    stepId: 'step-1',
    outcome: 'approved',
    deciderUserId: 'user-1',
    at: new Date(appliedAt.getTime() + STAMP_MAX_AGE_MS),
  } as const;

  it('accepts the decider’s own stamp of the step and code, up to 30 minutes old', () => {
    expect(STAMP_MAX_AGE_MS).toBe(30 * 60 * 1000);
    expect(checkStampForDecision(stamp, decision)).toBeNull();
  });

  it.each([
    ['no stamp', undefined, decision],
    ['a stamp of another step', { ...stamp, stepId: 'step-0' }, decision],
    ['another person’s stamp', { ...stamp, appliedByUserId: 'user-2' }, decision],
    [
      'a stamp one millisecond too old',
      stamp,
      { ...decision, at: new Date(decision.at.getTime() + 1) },
    ],
    [
      'a stamp dated after the decision',
      stamp,
      { ...decision, at: new Date(appliedAt.getTime() - 1) },
    ],
  ])('requires a new stamp for %s', (_name, given, at) => {
    expect(checkStampForDecision(given, at)).toBe('REVIEW_STAMP_REQUIRED');
  });

  it('accepts a decision at the very moment of the stamp', () => {
    expect(checkStampForDecision(stamp, { ...decision, at: appliedAt })).toBeNull();
  });

  it('refuses a stamp that shows another code', () => {
    expect(checkStampForDecision(stamp, { ...decision, outcome: 'revise_and_resubmit' })).toBe(
      'REVIEW_STAMP_CODE_MISMATCH',
    );
  });
});
