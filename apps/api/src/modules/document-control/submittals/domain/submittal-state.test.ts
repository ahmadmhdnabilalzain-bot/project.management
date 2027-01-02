import { describe, expect, it } from 'vitest';
import {
  checkCommand,
  commentRequired,
  SUBMITTAL_COMMANDS,
  SUBMITTAL_STATES,
  type SubmittalCommand,
  type SubmittalPosition,
  type SubmittalState,
  stateAfterEngine,
  workMayProceed,
  approvalStands,
} from './submittal-state.js';

const at = (state: SubmittalState, more: Partial<SubmittalPosition> = {}): SubmittalPosition => ({
  state,
  previousRevision: 'none',
  wasApproved: false,
  hasDecision: false,
  ...more,
});

/** Every state in which each command is allowed for a first revision with no decision. */
const ALLOWED: Readonly<Record<SubmittalCommand, readonly SubmittalState[]>> = {
  edit: ['draft'],
  submit: ['draft'],
  recall: ['submitted', 'in_review'],
  withdraw: ['draft', 'submitted', 'in_review', 'returned', 'rejected'],
  startRevision: ['returned', 'rejected', 'approved', 'approved_with_comments', 'withdrawn'],
  // Only for a draft that follows an approval, which a first revision does not.
  discardRevision: [],
};

describe('checkCommand', () => {
  for (const command of SUBMITTAL_COMMANDS) {
    it(`allows ${command} only in its states`, () => {
      const allowed = SUBMITTAL_STATES.filter((state) => checkCommand(command, at(state)).ok);
      expect(allowed).toEqual(SUBMITTAL_STATES.filter((s) => ALLOWED[command].includes(s)));
    });
  }

  it('refuses a recall once any step has a decision', () => {
    expect(checkCommand('recall', at('in_review', { hasDecision: true }))).toEqual({
      ok: false,
      refusal: 'decision_recorded',
    });
  });

  it('refuses to withdraw a draft revision opened after an approval', () => {
    expect(
      checkCommand('withdraw', at('draft', { previousRevision: 'approved', wasApproved: true })),
    ).toEqual({
      ok: false,
      refusal: 'approval_stands',
    });
    expect(checkCommand('withdraw', at('draft', { previousRevision: 'returned' })).ok).toBe(true);
  });

  it('throws away only a draft that follows an approval, and withdraws nothing once approved', () => {
    const approved = { wasApproved: true };
    expect(checkCommand('discardRevision', at('draft', approved)).ok).toBe(true);
    expect(checkCommand('discardRevision', at('in_review', approved)).ok).toBe(false);
    for (const state of SUBMITTAL_STATES) {
      expect(checkCommand('withdraw', at(state, approved)).ok).toBe(false);
    }
  });

  it('names a submit of a revision already in review', () => {
    expect(checkCommand('submit', at('in_review'))).toEqual({
      ok: false,
      refusal: 'revision_in_review',
    });
    expect(checkCommand('submit', at('withdrawn'))).toEqual({ ok: false, refusal: 'wrong_state' });
  });
});

describe('stateAfterEngine', () => {
  it('stays in review while the chain is open, whatever the last code was', () => {
    for (const decisiveOutcome of [null, 'approved', 'approved_with_comments'] as const) {
      expect(stateAfterEngine({ status: 'open', closeOutcome: null, decisiveOutcome })).toBe(
        'in_review',
      );
    }
  });

  it('returns on C and rejects on D', () => {
    const returned = { status: 'awaiting_resubmission', closeOutcome: null } as const;
    expect(stateAfterEngine({ ...returned, decisiveOutcome: 'revise_and_resubmit' })).toBe(
      'returned',
    );
    expect(stateAfterEngine({ ...returned, decisiveOutcome: 'rejected' })).toBe('rejected');
  });

  it('keeps_the_worse_code_of_two_reviews_side_by_side_whoever_answered_last', () => {
    expect(
      stateAfterEngine({
        status: 'closed',
        closeOutcome: 'approved_with_comments',
        decisiveOutcome: 'approved',
      }),
    ).toBe('approved_with_comments');
  });

  it('takes the code of a closed chain from the decisive outcome', () => {
    const closed = { status: 'closed' } as const;
    expect(
      stateAfterEngine({
        ...closed,
        closeOutcome: 'noted',
        decisiveOutcome: 'approved_with_comments',
      }),
    ).toBe('approved_with_comments');
    expect(
      stateAfterEngine({ ...closed, closeOutcome: 'approved', decisiveOutcome: 'approved' }),
    ).toBe('approved');
    expect(
      stateAfterEngine({ ...closed, closeOutcome: 'deemed_accepted', decisiveOutcome: null }),
    ).toBe('approved');
    expect(
      stateAfterEngine({ ...closed, closeOutcome: 'withdrawn', decisiveOutcome: 'approved' }),
    ).toBe('withdrawn');
  });

  it('refuses a snapshot it cannot read rather than guess', () => {
    expect(() =>
      stateAfterEngine({ status: 'closed', closeOutcome: 'noted', decisiveOutcome: null }),
    ).toThrow(/noted/);
    expect(() =>
      stateAfterEngine({
        status: 'awaiting_resubmission',
        closeOutcome: null,
        decisiveOutcome: 'approved',
      }),
    ).toThrow(/awaiting_resubmission/);
  });
});

describe('rules of a review', () => {
  it('lets work proceed only when the chain closed with A or B', () => {
    expect(SUBMITTAL_STATES.filter(workMayProceed)).toEqual(['approved', 'approved_with_comments']);
  });

  it('requires a comment for B, C and D, as the engine does', () => {
    expect(commentRequired('revise_and_resubmit')).toBe(true);
    expect(commentRequired('rejected')).toBe(true);
    expect(commentRequired('approved')).toBe(false);
    expect(commentRequired('approved_with_comments')).toBe(true);
    expect(commentRequired('for_information')).toBe(false);
  });
});

describe('whether the approval of a revised submittal stands', () => {
  it.each([
    [['approved'], true],
    [['draft', 'approved_with_comments'], true],
    [['returned', 'approved'], true],
    [['in_review', 'returned', 'approved'], true],
    [['rejected', 'approved'], false],
    [['draft', 'rejected', 'approved'], false],
    [['approved', 'rejected'], true],
    [['draft'], false],
  ] as const)('%j: %s', (states, stands) => {
    expect(approvalStands(states)).toBe(stands);
  });
});
