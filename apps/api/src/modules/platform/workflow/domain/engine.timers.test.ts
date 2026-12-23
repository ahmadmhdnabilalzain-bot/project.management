import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './fixtures.js';
import { fireTimer } from './tick.js';
import type { StepDefinition } from './definition.js';
import { T0, decide, makeDeps, start, stepOf } from './testing.js';

const DAY_MS = 86_400_000;

const timed = (overrides: Partial<StepDefinition> = {}): StepDefinition =>
  step('review', {
    sla: {
      due: { unit: 'calendar_days', amount: 10 },
      reminders: [{ fraction: 0.8 }],
      escalation: [
        { role: 'consultant_lead', after: { unit: 'calendar_days', amount: 2 } },
        { role: 'project_director', after: { unit: 'calendar_days', amount: 4 } },
      ],
    },
    ...overrides,
  });

describe('timers are created from the step SLA', () => {
  it('sets the due date and creates a reminder, a breach and each escalation level', async () => {
    const chain = definition(serial(timed()));
    const { state } = await start(chain);
    expect(stepOf(state, 'review').dueAt).toEqual(new Date(T0.getTime() + 10 * DAY_MS));
    const byKind = state.timers.map((t) => [t.kind, t.level, t.fireAt.getTime() - T0.getTime()]);
    expect(byKind).toEqual([
      ['reminder', 0, 8 * DAY_MS],
      ['breach', 0, 10 * DAY_MS],
      ['escalation', 1, 12 * DAY_MS],
      ['escalation', 2, 14 * DAY_MS],
    ]);
  });

  it.each([
    ['a date the record fixed', { day: '2026-12-21' }, new Date('2026-12-21T19:59:59Z')],
    ['no date', {}, new Date(T0.getTime() + 10 * DAY_MS)],
    ['something that is no date', { day: 'soon' }, new Date(T0.getTime() + 10 * DAY_MS)],
  ])('is due by %s', async (_what, facts, due) => {
    const sla = { due: { unit: 'calendar_days' as const, amount: 10 }, dueFact: 'day' };
    const chain = definition(serial(timed({ sla: { ...sla, reminders: [], escalation: [] } })));
    const { state } = await start(chain, { input: { factsPublic: facts } });
    expect(stepOf(state, 'review').dueAt).toEqual(due);
    expect(state.timers.map((t) => t.fireAt)).toEqual([due]);
  });

  it('creates no timers for a step without an SLA', async () => {
    const { state } = await start(definition(serial(step('plain'))));
    expect(state.timers).toEqual([]);
    expect(stepOf(state, 'plain').dueAt).toBeNull();
  });

  it('a decided step has its pending timers cancelled', async () => {
    const chain = definition(serial(timed(), step('next')));
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'review'));
    expect(state.timers.every((t) => t.status === 'cancelled')).toBe(true);
  });
});

describe('fireTimer', () => {
  const chain = definition(serial(timed()));
  const timerOf = (state: Awaited<ReturnType<typeof start>>['state'], kind: string, level = 0) => {
    const found = state.timers.find((t) => t.kind === kind && t.level === level);
    if (found === undefined) throw new Error(`no ${kind} timer`);
    return found;
  };

  it('a restore holds back no reminder and no breach', async () => {
    const { state } = await start(chain);
    for (const [kind, effect] of [
      ['reminder', 'reminder_due'],
      ['breach', 'sla_breached'],
    ] as const) {
      const next = await fireTimer(state, chain, timerOf(state, kind).id, makeDeps(), {
        accessLost: false,
        withheldBefore: new Date('2100-01-01T00:00:00Z'),
      });
      expect(next.effects.map((found) => found.type)).toEqual([effect]);
    }
  });

  it('a reminder raises reminder_due and bumps the step version, not the instance', async () => {
    const { state } = await start(chain);
    const next = await fireTimer(state, chain, timerOf(state, 'reminder').id, makeDeps());
    expect(next.effects).toEqual([{ type: 'reminder_due', stepId: stepOf(state, 'review').id }]);
    expect(stepOf(next.state, 'review').remindersFired).toBe(1);
    expect(stepOf(next.state, 'review').rowVersion).toBe(stepOf(state, 'review').rowVersion + 1);
    expect(next.state.rowVersion).toBe(state.rowVersion);
    expect(next.state.timers.find((t) => t.kind === 'reminder')?.status).toBe('fired');
  });

  it('the breach raises sla_breached level 0 and escalation never approves or reassigns', async () => {
    const { state } = await start(chain);
    const breach = await fireTimer(state, chain, timerOf(state, 'breach').id, makeDeps());
    expect(breach.effects).toEqual([
      { type: 'sla_breached', stepId: stepOf(state, 'review').id, level: 0 },
    ]);
    expect(stepOf(breach.state, 'review').breachLevel).toBe(1);
    const escalate = await fireTimer(
      breach.state,
      chain,
      timerOf(state, 'escalation', 2).id,
      makeDeps(),
    );
    expect(escalate.effects).toEqual([
      { type: 'sla_breached', stepId: stepOf(state, 'review').id, level: 2 },
    ]);
    expect(stepOf(escalate.state, 'review').breachLevel).toBe(3);
    expect(escalate.state.status).toBe('open');
    expect(stepOf(escalate.state, 'review').status).toBe('open');
    expect(stepOf(escalate.state, 'review').candidates).toEqual(stepOf(state, 'review').candidates);
    expect(escalate.state.decisions).toEqual([]);
  });

  it('is idempotent: a timer already fired or cancelled changes nothing', async () => {
    const { state } = await start(chain);
    const id = timerOf(state, 'reminder').id;
    const once = await fireTimer(state, chain, id, makeDeps());
    const twice = await fireTimer(once.state, chain, id, makeDeps());
    expect(twice.effects).toEqual([]);
    expect(twice.state).toBe(once.state);
    const unknown = await fireTimer(state, chain, 'no-such-timer', makeDeps());
    expect(unknown.effects).toEqual([]);
  });

  it('a timer of a step that is no longer open is cancelled without effect', async () => {
    const two = definition(serial(timed(), step('next')));
    const { state } = await start(two);
    const staleTimer = timerOf(state, 'breach');
    const decided = await decide(state, two, 'review');
    const next = await fireTimer(
      { ...decided.state, timers: state.timers },
      two,
      staleTimer.id,
      makeDeps(),
    );
    expect(next.effects).toEqual([]);
    expect(next.state.timers.find((t) => t.id === staleTimer.id)?.status).toBe('cancelled');
  });
});

describe('deemed outcomes (ADR-0014 D5)', () => {
  const deemedStep = (): StepDefinition =>
    step('ack', {
      outcomes: ['for_information'],
      allowDeemed: true,
      sla: {
        due: { unit: 'calendar_days', amount: 5 },
        reminders: [],
        escalation: [],
        deemedAfter: { unit: 'calendar_days', amount: 5 },
      },
    });
  const timerOf = (state: Awaited<ReturnType<typeof start>>['state']) => {
    const found = state.timers.find((t) => t.kind === 'deemed');
    if (found === undefined) throw new Error('no deemed timer');
    return found;
  };

  it('the timer records deemed_accepted as the system and closes the instance as deemed_accepted', async () => {
    const chain = definition(serial(deemedStep()), { deemedBasis: 'template' });
    const { state } = await start(chain);
    const next = await fireTimer(state, chain, timerOf(state).id, makeDeps());
    expect(next.state.status).toBe('closed');
    expect(next.state.closeOutcome).toBe('deemed_accepted');
    expect(next.state.decisiveOutcome).toBe('deemed_accepted');
    expect(next.state.closedBy).toBe('system');
    expect(next.state.decisions[0]).toMatchObject({ actorId: null, outcome: 'deemed_accepted' });
    expect(stepOf(next.state, 'ack').decidedBy).toBeNull();
    expect(next.effects.map((e) => e.type)).toEqual(['step_decided', 'closed']);
  });

  it('grants nothing when the parties could not see the step when the deemed moment passed', async () => {
    const chain = definition(serial(deemedStep()), { deemedBasis: 'template' });
    const { state } = await start(chain);
    const next = await fireTimer(state, chain, timerOf(state).id, makeDeps(), { accessLost: true });
    expect(next.state.status).toBe('open');
    expect(stepOf(next.state, 'ack').status).toBe('open');
    expect(next.state.decisions).toEqual([]);
    expect(timerOf(next.state).status).toBe('cancelled');
    expect(next.effects).toEqual([
      { type: 'deemed_withheld', stepId: stepOf(state, 'ack').id, reason: 'access_lost' },
    ]);
  });

  const firedAfter = async (seconds: number) => {
    const chain = definition(serial(deemedStep()), { deemedBasis: 'template' });
    const { state } = await start(chain);
    const timer = timerOf(state);
    const now = new Date(timer.fireAt.getTime() + seconds * 1000);
    return {
      ...(await fireTimer(state, chain, timer.id, { ...makeDeps(), now })),
      dueAt: stepOf(state, 'ack').dueAt,
      now,
    };
  };

  it('is granted up to exactly 24 hours late, keeping the original due date', async () => {
    const next = await firedAfter(24 * 3600);
    expect(next.state.closeOutcome).toBe('deemed_accepted');
    expect(stepOf(next.state, 'ack').dueAt).toEqual(next.dueAt);
  });

  it('is withheld one second past 24 hours: the step stays open, marked overdue', async () => {
    const next = await firedAfter(24 * 3600 + 1);
    expect(next.state.status).toBe('open');
    expect(next.state.decisions).toEqual([]);
    expect(stepOf(next.state, 'ack')).toMatchObject({
      status: 'open',
      breachLevel: 1,
      deemedWithheldAt: next.now,
    });
    expect(next.effects.map((effect) => effect.type)).toEqual(['deemed_withheld']);
  });

  const restoredAt = async (offsetMs: number) => {
    const chain = definition(serial(deemedStep()), { deemedBasis: 'template' });
    const { state } = await start(chain);
    const timer = timerOf(state);
    return fireTimer(
      state,
      chain,
      timer.id,
      { ...makeDeps(), now: new Date(timer.fireAt.getTime() + 3_600_000) },
      { accessLost: false, withheldBefore: new Date(timer.fireAt.getTime() + offsetMs) },
    );
  };

  it('grants nothing that fell due before the restore of the database', async () => {
    const next = await restoredAt(1);
    expect(next.state.decisions).toEqual([]);
    expect(next.effects).toMatchObject([{ type: 'deemed_withheld', reason: 'restored' }]);
  });

  it('grants what falls due at that instant or after it', async () => {
    for (const offset of [0, -1]) {
      expect((await restoredAt(offset)).state.closeOutcome).toBe('deemed_accepted');
    }
  });

  it('names lateness as the reason when nothing else holds the outcome back', async () => {
    const next = await firedAfter(24 * 3600 + 1);
    expect(next.effects).toMatchObject([{ reason: 'late' }]);
  });

  it('a contract basis needs the module to pass the clause; without it the timer does nothing', async () => {
    const chain = definition(serial(deemedStep()), { deemedBasis: 'contract' });
    const without = await start(chain);
    const none = await fireTimer(without.state, chain, timerOf(without.state).id, makeDeps());
    expect(none.effects).toEqual([]);
    expect(none.state.status).toBe('open');
    const withClause = await start(chain, { input: { deemedProvision: true } });
    const done = await fireTimer(withClause.state, chain, timerOf(withClause.state).id, makeDeps());
    expect(done.state.closeOutcome).toBe('deemed_accepted');
  });

  it('a step that does not allow deemed never gets a deemed outcome from the timer', async () => {
    const chain = definition(serial(step('review')), { deemedBasis: 'template' });
    const { state } = await start(chain);
    expect(state.timers.some((t) => t.kind === 'deemed')).toBe(false);
  });

  it('no timer ever produces approved or approved_with_comments', async () => {
    const chain = definition(serial(deemedStep()), { deemedBasis: 'template' });
    const { state } = await start(chain);
    const next = await fireTimer(state, chain, timerOf(state).id, makeDeps());
    expect(next.state.decisions.map((d) => d.outcome)).not.toContain('approved');
    expect(next.state.decisions.map((d) => d.outcome)).not.toContain('approved_with_comments');
  });
});
