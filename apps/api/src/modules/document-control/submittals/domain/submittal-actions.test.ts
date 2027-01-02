import { describe, expect, it } from 'vitest';
import { actionsFor, type ActionPosition, type ActionViewer } from './submittal-actions.js';

const AUTHOR = 'author';
const all: ActionViewer = {
  userId: AUTHOR,
  mayEdit: true,
  maySubmit: true,
  mayClose: true,
  mayCreate: true,
};
const at = (
  state: ActionPosition['state'],
  over: Partial<ActionPosition> = {},
): ActionPosition => ({
  state,
  previousRevision: 'none',
  hasDecision: false,
  submitterId: null,
  sharedOutside: false,
  senderLeft: false,
  wasSent: true,
  ...over,
});
const inReview = at('in_review', { submitterId: AUTHOR });

describe('the commands a caller is offered', () => {
  it.each([
    ['draft', ['edit', 'submit', 'withdraw']],
    ['returned', ['withdraw', 'startRevision']],
    ['rejected', ['withdraw', 'startRevision']],
    ['approved', []],
    ['approved_with_comments', []],
    ['withdrawn', ['startRevision']],
  ] as const)('on a %s submittal: %j', (state, offered) => {
    expect(actionsFor(at(state), all)).toEqual(offered);
  });

  it('offers a recall to whoever sent it, until a step has a decision', () => {
    expect(actionsFor(inReview, all)).toEqual(['recall', 'withdraw']);
    expect(actionsFor(inReview, { ...all, userId: 'a colleague' })).toEqual(['withdraw']);
    expect(actionsFor({ ...inReview, hasDecision: true }, all)).toEqual(['withdraw']);
    expect(actionsFor({ ...inReview, sharedOutside: true }, all)).toEqual(['withdraw']);
  });

  it('offers a holder of a departed sender its recall only if it may also open a revision', () => {
    const left = { ...inReview, senderLeft: true, sharedOutside: true, hasDecision: true };

    expect(actionsFor(left, all)).toContain('recall');
    expect(actionsFor(left, { ...all, mayCreate: false })).not.toContain('recall');
    expect(actionsFor(left, { ...all, maySubmit: false })).not.toContain('recall');
  });

  it('offers no new revision of a draft that was withdrawn before it was ever sent', () => {
    expect(actionsFor(at('withdrawn', { wasSent: false }), all)).toEqual([]);
  });

  it('offers no withdrawal of a draft that follows an approval', () => {
    expect(actionsFor(at('draft', { previousRevision: 'approved' }), all)).toEqual([
      'edit',
      'submit',
    ]);
  });

  it('offers each command only with its own right', () => {
    const none = { ...all, mayEdit: false, maySubmit: false, mayClose: false, mayCreate: false };
    for (const state of ['draft', 'returned'] as const) {
      expect(actionsFor(at(state), none)).toEqual([]);
    }
    expect(actionsFor(inReview, none)).toEqual([]);
    expect(actionsFor(at('returned'), { ...none, mayCreate: true })).toEqual(['startRevision']);
    expect(actionsFor(at('returned'), { ...none, mayClose: true })).toEqual(['withdraw']);
  });
});
