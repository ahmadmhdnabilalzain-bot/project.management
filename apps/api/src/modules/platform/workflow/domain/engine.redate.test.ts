import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './fixtures.js';
import { redateStep } from './redate.js';
import { decide, makeDeps, start, stepOf, T0 } from './testing.js';
import { fireTimer } from './tick.js';

const DAY_MS = 86_400_000;
const at = (days: number): Date => new Date(T0.getTime() + days * DAY_MS);

const chain = definition(
  serial(
    step('review', {
      sla: {
        due: { unit: 'calendar_days', amount: 10 },
        reminders: [{ fraction: 0.8 }],
        escalation: [{ role: 'consultant_lead', after: { unit: 'calendar_days', amount: 2 } }],
      },
    }),
    step('plain'),
  ),
);

const opened = async () => {
  const { state } = await start(chain);
  return { state, review: stepOf(state, 'review') };
};

describe('moving the due date of an open step later', () => {
  it('sets the new date and moves the step’s own timers to it', async () => {
    const { state, review } = await opened();

    const next = await redateStep(
      state,
      chain,
      { stepId: review.id, dueAt: at(20), expectedStepRowVersion: review.rowVersion },
      makeDeps({ now: at(5) }),
    );

    expect(stepOf(next.state, 'review').dueAt).toEqual(at(20));
    expect(stepOf(next.state, 'review').rowVersion).toBe(review.rowVersion + 1);
    expect(next.state.rowVersion).toBe(state.rowVersion + 1);
    const pending = next.state.timers.filter((timer) => timer.status === 'pending');
    expect(pending.map((timer) => [timer.kind, timer.fireAt])).toEqual([
      // Eight tenths of what is left from the moment of the change.
      ['reminder', at(17)],
      ['breach', at(20)],
      ['escalation', at(22)],
    ]);
    // One timer of each kind and level, as the database holds them: moved, not added again.
    expect(next.state.timers.map((timer) => timer.id)).toEqual(state.timers.map((t) => t.id));
    expect(next.effects).toEqual([{ type: 'step_redated', stepId: review.id }]);
  });

  it('takes away the overdue mark of a step that was late', async () => {
    const { state, review } = await opened();
    const breach = state.timers.find((timer) => timer.kind === 'breach');
    const late = await fireTimer(state, chain, breach?.id ?? '', makeDeps({ now: at(10) }), {
      accessLost: false,
    });
    expect(stepOf(late.state, 'review').breachLevel).toBe(1);

    const next = await redateStep(
      late.state,
      chain,
      { stepId: review.id, dueAt: at(20) },
      makeDeps({ now: at(11) }),
    );

    expect(stepOf(next.state, 'review').breachLevel).toBe(0);
  });

  it.each([
    ['the same date', at(10)],
    ['an earlier date', at(9)],
  ])('refuses %s', async (_what, dueAt) => {
    const { state, review } = await opened();

    await expect(
      redateStep(state, chain, { stepId: review.id, dueAt }, makeDeps({ now: at(1) })),
    ).rejects.toMatchObject({ rule: 'DUE_DATE_NOT_LATER' });
  });

  it('refuses a date that has passed, however late the step is', async () => {
    const { state, review } = await opened();

    await expect(
      redateStep(state, chain, { stepId: review.id, dueAt: at(11) }, makeDeps({ now: at(12) })),
    ).rejects.toMatchObject({ rule: 'DUE_DATE_NOT_LATER' });
  });

  it('refuses a step that has no due date, and one that is no longer open', async () => {
    const { state, review } = await opened();
    const decided = await decide(state, chain, 'review');
    const plain = stepOf(decided.state, 'plain');

    await expect(
      redateStep(decided.state, chain, { stepId: plain.id, dueAt: at(20) }, makeDeps()),
    ).rejects.toMatchObject({ rule: 'DUE_DATE_NOT_LATER' });
    await expect(
      redateStep(decided.state, chain, { stepId: review.id, dueAt: at(20) }, makeDeps()),
    ).rejects.toMatchObject({ rule: 'STEP_NOT_OPEN' });
  });

  it('refuses a version the caller no longer holds', async () => {
    const { state, review } = await opened();

    await expect(
      redateStep(
        state,
        chain,
        { stepId: review.id, dueAt: at(20), expectedStepRowVersion: review.rowVersion + 1 },
        makeDeps(),
      ),
    ).rejects.toMatchObject({ rule: 'STALE_VERSION' });
  });
});
