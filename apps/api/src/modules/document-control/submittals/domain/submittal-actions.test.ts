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
  wasApproved: false,
  revisableWhenApproved: false,
  hasDecision: false,
  submitterId: null,
  sharedOutside: false,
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

  it('offers no new revision of a draft that was withdrawn before it was ever sent', () => {
    expect(actionsFor(at('withdrawn', { wasSent: false }), all)).toEqual([]);
  });

  it('offers no withdrawal of a draft that follows an approval', () => {
    expect(
      actionsFor(at('draft', { previousRevision: 'approved', wasApproved: true }), all),
    ).toEqual(['edit', 'submit', 'discardRevision']);
  });

  it('offers a new revision after an approval only for a kind that takes one', () => {
    const approved = { wasApproved: true };
    expect(actionsFor(at('approved', approved), all)).toEqual([]);
    for (const state of ['approved', 'approved_with_comments'] as const) {
      const sample = at(state, { ...approved, revisableWhenApproved: true });
      expect(actionsFor(sample, all)).toEqual(['startRevision']);
    }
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
