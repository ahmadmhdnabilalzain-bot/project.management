import { describe, expect, it } from 'vitest';
import { definition, group, serial, step } from './fixtures.js';
import { reassignStep } from './reassign.js';
import { decide, makeDeps, start, statusOf, stepOf } from './testing.js';
import { validateDefinition } from './validate-definition.js';
import { eligibleCandidates } from './rules.js';
import type { WorkflowState } from './state.js';

/** An approval must never get stuck because a person left or a group can no longer finish. */

const reassign = (
  state: WorkflowState,
  chain: ReturnType<typeof definition>,
  key: string,
  candidates: readonly string[],
  expectedStepRowVersion?: number,
) =>
  reassignStep(
    state,
    chain,
    { stepId: stepOf(state, key).id, expectedStepRowVersion },
    makeDeps({ candidates: { [key]: candidates }, now: new Date('2026-12-09T08:00:00.000Z') }),
  );

const handedTo = (
  state: WorkflowState,
  chain: ReturnType<typeof definition>,
  key: string,
): readonly string[] =>
  eligibleCandidates(state, chain, stepOf(state, key).id).map((assignee) => assignee.userId);

describe('reassigning a step whose people changed', () => {
  const sla = {
    due: { unit: 'calendar_days', amount: 7 },
    reminders: [],
    escalation: [],
  } as const;
  const chain = definition(
    serial(step('review', { sla: { ...sla, reminders: [], escalation: [] } })),
  );

  it('gives the step to whoever holds the role now, and keeps its due date and timers', async () => {
    const { state } = await start(chain, { candidates: { review: ['leaver'] } });
    const before = stepOf(state, 'review');

    const result = await reassign(state, chain, 'review', ['successor']);

    const after = stepOf(result.state, 'review');
    expect(after.candidates).toEqual([{ userId: 'successor', organisationId: 'org-a' }]);
    expect(after).toMatchObject({ status: 'open', dueAt: before.dueAt, openedAt: before.openedAt });
    expect(after.rowVersion).toBe(before.rowVersion + 1);
    expect(result.state.rowVersion).toBe(state.rowVersion + 1);
    expect(result.state.timers).toEqual(state.timers);
    expect(result.effects).toEqual([
      { type: 'step_reassigned', stepId: before.id, added: ['successor'] },
    ]);
    const decided = await decide(result.state, chain, 'review', { actorId: 'successor' });
    expect(decided.state.status).toBe('closed');
  });

  it('never gives the step to who submitted the record, whatever the template says', async () => {
    const { state } = await start(chain, { candidates: { review: ['leaver'] } });
    const result = await reassign(state, chain, 'review', ['author', 'successor']);
    expect(stepOf(result.state, 'review').candidates.map((c) => c.userId)).toEqual(['successor']);
  });

  it('refuses when nobody else may take the step, and changes nothing', async () => {
    const { state } = await start(chain, { candidates: { review: ['leaver'] } });
    await expect(reassign(state, chain, 'review', ['author'])).rejects.toMatchObject({
      rule: 'NO_ELIGIBLE_ASSIGNEE',
      status: 422,
    });
    await expect(reassign(state, chain, 'review', [])).rejects.toMatchObject({
      rule: 'NO_ELIGIBLE_ASSIGNEE',
    });
  });

  it('refuses when the role still resolves to the same people', async () => {
    const { state } = await start(chain, { candidates: { review: ['one', 'two'] } });
    await expect(reassign(state, chain, 'review', ['two', 'one'])).rejects.toMatchObject({
      rule: 'ASSIGNEES_UNCHANGED',
      status: 422,
    });
  });

  it('refuses a stale version, then a step that is not open', async () => {
    const { state } = await start(chain);
    const seen = stepOf(state, 'review').rowVersion;
    const decided = await decide(state, chain, 'review');
    await expect(reassign(decided.state, chain, 'review', ['x'], seen)).rejects.toMatchObject({
      rule: 'STALE_VERSION',
    });
    await expect(reassign(decided.state, chain, 'review', ['x'])).rejects.toMatchObject({
      rule: 'STEP_NOT_OPEN',
    });
  });

  it('opens an unassignable step, with a due date and timers from now', async () => {
    const { state } = await start(chain, { candidates: { review: [] } });
    expect(statusOf(state)).toEqual({ review: 'unassignable' });
    const result = await reassign(state, chain, 'review', ['successor']);
    expect(stepOf(result.state, 'review')).toMatchObject({
      status: 'open',
      openedAt: new Date('2026-12-09T08:00:00.000Z'),
      dueAt: new Date('2026-12-16T08:00:00.000Z'),
    });
    expect(result.state.timers.map((timer) => timer.kind)).toEqual(['breach']);
    expect(result.effects.map((effect) => effect.type)).toEqual(['step_opened']);
  });
});

describe('a restart by somebody outside the company of the step', () => {
  const chain = definition(serial(step('review')));
  const restart = (state: WorkflowState, candidates: readonly string[]) =>
    reassignStep(
      state,
      chain,
      { stepId: stepOf(state, 'review').id, neutral: true },
      makeDeps({ candidates: { review: candidates } }),
    );

  it.each([
    ['other people hold the role now', ['two'], ['two']],
    ['the same people hold it', ['one'], []],
    ['nobody holds it', [], null],
  ])('answers alike when %s', async (_, candidates, added) => {
    const { state } = await start(chain, { candidates: { review: ['one'] } });
    const result = await restart(state, candidates);
    const after = stepOf(result.state, 'review');
    expect(after).toMatchObject({
      status: 'open',
      rowVersion: stepOf(state, 'review').rowVersion + 1,
    });
    expect(after.candidates.map((c) => c.userId)).toEqual(
      candidates.length === 0 ? ['one'] : candidates,
    );
    expect(result.effects).toEqual(
      added === null ? [] : [{ type: 'step_reassigned', stepId: after.id, added }],
    );
  });
});

describe('a group with skipped members', () => {
  const skipped = { '==': [{ var: 'facts.extra' }, true] } as const;
  const chain = definition([
    group(
      { nOfM: 2 },
      step('a'),
      step('b', { when: skipped as never }),
      step('c', { when: skipped as never }),
    ),
  ]);

  it('needs no more decisions than it has members that apply', async () => {
    const { state } = await start(chain, { input: { factsPublic: { extra: false } } });
    expect(statusOf(state)).toEqual({ a: 'open', b: 'skipped', c: 'skipped' });
    const done = await decide(state, chain, 'a');
    expect(done.state.status).toBe('closed');
  });
});

describe('one person, one step of a group', () => {
  const chain = definition([group('all', step('a'), step('b'))]);

  it('refuses a decision that would leave another step with nobody, while someone else could take this one', async () => {
    const { state } = await start(chain, { candidates: { a: ['one', 'two'], b: ['one'] } });
    await expect(decide(state, chain, 'a', { actorId: 'one' })).rejects.toMatchObject({
      rule: 'DECISION_WOULD_STRAND_STEP',
      status: 422,
    });
    const first = await decide(state, chain, 'a', { actorId: 'two' });
    const done = await decide(first.state, chain, 'b', { actorId: 'one' });
    expect(done.state.status).toBe('closed');
  });

  it.each([
    ['the person decided for', { a: ['anna', 'carl'], b: ['anna'] }],
    ['the delegate', { a: ['anna', 'carl'], b: ['dina'] }],
  ])(
    'refuses a delegated decision that would leave %s as the only one elsewhere',
    async (_who, candidates) => {
      const { state } = await start(chain, { candidates });
      const delegated = decide(state, chain, 'a', { actorId: 'dina', actingForId: 'anna' });
      await expect(delegated).rejects.toMatchObject({ rule: 'DECISION_WOULD_STRAND_STEP' });
    },
  );

  it('takes the work item of both from the other steps after a delegated decision', async () => {
    const { state } = await start(chain, {
      candidates: { a: ['anna', 'carl'], b: ['anna', 'dina', 'ben'] },
    });
    const { effects } = await decide(state, chain, 'a', { actorId: 'dina', actingForId: 'anna' });

    const stepId = stepOf(state, 'b').id;
    expect(effects.filter((effect) => effect.type === 'assignees_changed')).toEqual([
      { type: 'assignees_changed', stepId, userId: 'dina' },
      { type: 'assignees_changed', stepId, userId: 'anna' },
    ]);
  });

  it('shows a step no one person can be left for as unassignable, so that it can be reassigned', async () => {
    const { state, effects } = await start(chain, { candidates: { a: ['one'], b: ['one'] } });
    expect(statusOf(state)).toEqual({ a: 'open', b: 'unassignable' });
    expect(effects).toContainEqual({ type: 'step_unassignable', stepId: stepOf(state, 'b').id });
    const retry = (current: WorkflowState, candidates: readonly string[]) =>
      reassign(current, chain, 'b', candidates);
    await expect(retry(state, ['one'])).rejects.toMatchObject({ rule: 'NO_ELIGIBLE_ASSIGNEE' });

    const first = await decide(state, chain, 'a', { actorId: 'one' });
    const reassigned = await retry(first.state, ['one', 'two']);
    const done = await decide(reassigned.state, chain, 'b', { actorId: 'two' });
    expect(done.state.status).toBe('closed');
  });

  it('refuses a reassignment that would leave another open step with nobody', async () => {
    const { state } = await start(chain, { candidates: { a: ['one', 'two'], b: ['two'] } });
    await expect(reassign(state, chain, 'a', ['two'])).rejects.toMatchObject({
      rule: 'DECISION_WOULD_STRAND_STEP',
    });
  });

  it('counts the steps together: two steps that only one other person holds need two people', async () => {
    const three = definition([group('all', step('a'), step('b'), step('c'))]);
    const { state } = await start(three, {
      candidates: { a: ['one', 'two'], b: ['one', 'two'], c: ['one', 'two', 'three'] },
    });
    // After `one` takes a, b needs `two` and c still has `three`: allowed.
    const first = await decide(state, three, 'a', { actorId: 'one' });
    expect(statusOf(first.state)['a']).toBe('decided');
    const tight = await start(three, {
      candidates: { a: ['one', 'two'], b: ['one', 'three'], c: ['one', 'three'] },
    });
    // b and c both need `one` or `three`: if `one` takes a, only `three` is left for two steps.
    await expect(decide(tight.state, three, 'a', { actorId: 'one' })).rejects.toMatchObject({
      rule: 'DECISION_WOULD_STRAND_STEP',
    });
  });

  it('allows it when the decision completes the stage anyway', async () => {
    const any = definition([group('any', step('a'), step('b'))]);
    const { state } = await start(any, { candidates: { a: ['one'], b: ['one'] } });
    expect((await decide(state, any, 'a', { actorId: 'one' })).state.status).toBe('closed');
  });
});

describe('who is handed a work item', () => {
  it('only people a maker-checker rule does not bar, while the candidates keep everyone', async () => {
    const chain = definition(
      serial(step('review', { constraints: { actorNot: ['instance.submitter'] } })),
    );
    const { state, effects } = await start(chain, { candidates: { review: ['author', 'one'] } });
    const review = stepOf(state, 'review');
    expect(review.candidates.map((c) => c.userId)).toEqual(['author', 'one']);
    expect(effects).toEqual([{ type: 'step_opened', stepId: review.id }]);
    expect(handedTo(state, chain, 'review')).toEqual(['one']);
  });

  it('takes a sibling step of a group from who has just decided one', async () => {
    const chain = definition([group('all', step('a'), step('b'))]);
    const { state } = await start(chain, { candidates: { a: ['one', 'two'], b: ['one', 'two'] } });
    const result = await decide(state, chain, 'a', { actorId: 'one' });
    const b = stepOf(result.state, 'b');
    expect(result.effects).toContainEqual({
      type: 'assignees_changed',
      stepId: b.id,
      userId: 'one',
    });
    expect(handedTo(result.state, chain, 'b')).toEqual(['two']);
  });
});

describe('a group whose steps can all be deemed', () => {
  const deemed = {
    allowDeemed: true,
    sla: {
      due: { unit: 'calendar_days', amount: 7 },
      deemedAfter: { unit: 'calendar_days', amount: 1 },
    },
  } as const;
  const raw = (rank: readonly string[]) => ({
    deemedBasis: 'template',
    stages: [
      {
        group: {
          key: 'g',
          join: 'all',
          outcomeRank: rank,
          steps: [
            { ...step('a'), ...deemed },
            { ...step('b'), ...deemed },
          ],
        },
      },
    ],
  });
  const without = ['rejected', 'revise_and_resubmit', 'approved_with_comments', 'approved'];

  it('must rank deemed_accepted, or the group could never have a result', () => {
    expect(() => validateDefinition(raw(without))).toThrow(
      expect.objectContaining({
        rule: 'TEMPLATE_INVALID',
        issues: [{ path: 'group g', message: 'outcomeRank does not rank "deemed_accepted"' }],
      }),
    );
    expect(() => validateDefinition(raw([...without, 'deemed_accepted']))).not.toThrow();
  });
});
