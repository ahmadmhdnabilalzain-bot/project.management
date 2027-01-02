import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { answerClarification, requestClarification } from './clarification.js';
import { fireTimer } from './tick.js';
import { defaultWorkingCalendar } from '../../../../platform/calendar/index.js';
import { tenantBusinessCalendar } from '../tenant-business-calendar.js';
import { definition, group, serial, step } from './fixtures.js';
import { decide, everyDayCalendar, makeDeps, start, stepOf, T0 } from './testing.js';
import { validateDefinition } from './validate-definition.js';
import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';

const HOUR = 3_600_000;

/** The rule an act was refused by, or undefined when it went through. */
function ruleOf(act: () => unknown): string | undefined {
  try {
    act();
    return undefined;
  } catch (error) {
    if (error instanceof WorkflowRuleError) return error.rule;
    throw error;
  }
}
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);

const review = (max: number) =>
  step('review', {
    clarification: { max },
    sla: {
      due: { unit: 'hours', amount: 10 },
      reminders: [{ fraction: 0.5 }],
      escalation: [{ role: 'manager', after: { unit: 'hours', amount: 4 } }],
      pauseOn: ['request_clarification'],
    },
  });

const asking = definition(serial(review(2)));

const reviewer = { actorId: 'reviewer', actorOrganisationId: 'org-a' };
const author = { actorId: 'author', actorOrganisationId: 'org-a' };
const REPLY = '00000000-0000-4000-8000-000000000001';

const ask = (state: Parameters<typeof requestClarification>[0], now: Date, def = asking) =>
  requestClarification(
    state,
    def,
    { stepId: stepOf(state, 'review').id, ...reviewer, comment: 'Which grid line?' },
    makeDeps({ now }),
  );

const answer = (state: Parameters<typeof answerClarification>[0], now: Date) =>
  answerClarification(
    state,
    { stepId: stepOf(state, 'review').id, ...author, replyRef: REPLY },
    asking,
    makeDeps({ now }),
  );

const fireTimes = (state: Parameters<typeof answerClarification>[0]) =>
  state.timers
    .filter((timer) => timer.status !== 'cancelled')
    .map((timer) => [timer.kind, timer.status, timer.fireAt]);

describe('clarification', () => {
  it('keeps the step open, stops its clock and records the question', async () => {
    const opened = (await start(asking)).state;

    const { state, effects } = ask(opened, at(4));
    const review = stepOf(state, 'review');

    expect(review.status).toBe('open');
    expect(review.awaitingSince).toEqual(at(4));
    expect(review.dueAt).toBeNull();
    expect(review.remainingBusinessMs).toBe(6 * HOUR);
    expect(state.timers.every((timer) => timer.status === 'paused')).toBe(true);
    expect(state.decisions).toHaveLength(0);
    expect(review.clarifications).toEqual([
      {
        kind: 'requested',
        at: at(4).toISOString(),
        by: 'reviewer',
        organisationId: 'org-a',
        text: 'Which grid line?',
      },
    ]);
    expect(effects).toEqual([{ type: 'clarification_requested', stepId: review.id }]);
  });

  it('asks the calendar for a due date, not for a plain sum of business time', async () => {
    const paused = ask((await start(asking)).state, at(4)).state;
    const calendar = {
      ...everyDayCalendar,
      dueAfterBusinessMs: (from: Date, ms: number) => new Date(from.getTime() + ms + HOUR),
    };

    const { state } = answerClarification(
      paused,
      { stepId: stepOf(paused, 'review').id, ...author, replyRef: REPLY },
      asking,
      makeDeps({ now: at(100), calendar }),
    );

    expect(stepOf(state, 'review').dueAt).toEqual(at(107));
  });

  it('goes on in the same cycle with the time that was left', async () => {
    const opened = (await start(asking)).state;
    const paused = ask(opened, at(4)).state;

    const { state, effects } = answer(paused, at(100));
    const review = stepOf(state, 'review');

    expect(state.cycle).toBe(1);
    expect(review.awaitingSince).toBeNull();
    expect(review.remainingBusinessMs).toBeNull();
    expect(review.dueAt).toEqual(at(106));
    expect(review.candidates).toEqual(stepOf(opened, 'review').candidates);
    // The reminder was at hour 5, the breach at 10 and the escalation at 14: each 96 hours later.
    expect(fireTimes(state)).toEqual([
      ['reminder', 'pending', at(101)],
      ['breach', 'pending', at(106)],
      ['escalation', 'pending', at(110)],
    ]);
    expect(review.clarifications.map((entry) => entry.kind)).toEqual(['requested', 'answered']);
    expect(effects).toEqual([{ type: 'clarification_answered', stepId: review.id }]);
  });

  it('conserves the time left across any number of pauses', async () => {
    const opened = (await start(asking)).state;
    const many = definition(serial(review(5)));
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 500 })), {
          maxLength: 3,
        }),
        (pauses) => {
          let state = opened;
          let now = 0;
          let waited = 0;
          for (const [works, waits] of pauses) {
            now += works;
            state = ask(state, at(now), many).state;
            now += waits;
            waited += waits;
            state = answer(state, at(now)).state;
          }
          expect(stepOf(state, 'review').dueAt).toEqual(at(10 + waited));
        },
      ),
    );
  });

  it('leaves the clock running where the template does not pause on a question', async () => {
    const running = definition(
      serial(
        step('review', {
          clarification: { max: 1 },
          sla: { due: { unit: 'hours', amount: 10 }, reminders: [], escalation: [] },
        }),
      ),
    );
    const opened = (await start(running)).state;

    const state = ask(opened, at(4), running).state;

    expect(stepOf(state, 'review').awaitingSince).toEqual(at(4));
    expect(stepOf(state, 'review').dueAt).toEqual(at(10));
    expect(state.timers.every((timer) => timer.status === 'pending')).toBe(true);
  });

  it('leaves a step that was already overdue overdue', async () => {
    const opened = (await start(asking)).state;

    const paused = ask(opened, at(12)).state;
    const resumed = answer(paused, at(20)).state;

    expect(stepOf(paused, 'review').dueAt).toEqual(at(10));
    expect(stepOf(resumed, 'review').dueAt).toEqual(at(10));
  });

  it('lets the reviewer decide without waiting, and cancels the stopped timers', async () => {
    const paused = ask((await start(asking)).state, at(4)).state;

    const { state } = await decide(paused, asking, 'review');

    expect(state.timers.map((timer) => timer.status)).toEqual([
      'cancelled',
      'cancelled',
      'cancelled',
    ]);
    expect(state.status).toBe('closed');
  });

  it('gives a step decided while its question waits the due moment it had left', async () => {
    const paused = ask((await start(asking)).state, at(4)).state;

    const { state } = await decide(paused, asking, 'review', {}, { now: at(100) });

    const review = stepOf(state, 'review');
    // Six of the ten hours were left when the question stopped the clock.
    expect(review.dueAt).toEqual(at(106));
    expect(review.remainingBusinessMs).toBeNull();
    expect(state.timers.every((timer) => timer.status === 'cancelled')).toBe(true);
  });

  it('gives a parallel step cancelled while its question waits the due moment it had left', async () => {
    const either = definition([group('any', review(2), step('other'))]);
    const paused = ask((await start(either)).state, at(4), either).state;

    const { state } = await decide(paused, either, 'other', {}, { now: at(100) });

    const cancelled = stepOf(state, 'review');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.dueAt).toEqual(at(106));
    expect(cancelled.remainingBusinessMs).toBeNull();
    expect(cancelled.awaitingSince).toBeNull();
    expect(state.timers.every((timer) => timer.status === 'cancelled')).toBe(true);
  });

  it('refuses a question from a delegate when either person is barred by maker-checker', async () => {
    const barred = definition(
      serial(
        step('review', {
          clarification: { max: 1 },
          constraints: { actorNot: ['instance.submitter'] },
        }),
      ),
    );
    const opened = (await start(barred, { candidates: { review: ['reviewer', 'author'] } })).state;
    const [maker = ''] = opened.submitterIds;
    const put = (actorId: string, actingForId: string) =>
      requestClarification(
        opened,
        barred,
        {
          stepId: stepOf(opened, 'review').id,
          actorId,
          actingForId,
          actorOrganisationId: 'org-a',
          comment: 'Which grid line?',
        },
        makeDeps(),
      );

    expect(maker).not.toBe('');
    // The maker standing in for the reviewer, and a deputy standing in for the maker.
    expect(ruleOf(() => put(maker, 'reviewer'))).toBe(WORKFLOW_RULES.segregationOfDuties);
    expect(ruleOf(() => put('deputy', maker))).toBe(WORKFLOW_RULES.segregationOfDuties);
  });

  it('refuses a second question while one waits, and one past the limit', async () => {
    const opened = (await start(asking)).state;
    const paused = ask(opened, at(1)).state;
    expect(() => ask(paused, at(2))).toThrow(
      expect.objectContaining({ rule: 'OUTCOME_NOT_ALLOWED' }),
    );

    const twice = answer(ask(answer(paused, at(3)).state, at(4)).state, at(5)).state;
    expect(() => ask(twice, at(6))).toThrow(
      expect.objectContaining({ rule: 'CLARIFICATION_LIMIT_REACHED' }),
    );
  });

  it('refuses a question on a step that does not allow one', async () => {
    const plain = definition(serial(step('review')));
    const opened = (await start(plain)).state;

    expect(() => ask(opened, at(1), plain)).toThrow(
      expect.objectContaining({ rule: 'OUTCOME_NOT_ALLOWED' }),
    );
  });

  it('refuses a question from somebody who is not an assignee', async () => {
    const opened = (await start(asking)).state;

    expect(() =>
      requestClarification(
        opened,
        asking,
        { stepId: stepOf(opened, 'review').id, ...author, comment: 'x' },
        makeDeps(),
      ),
    ).toThrow(expect.objectContaining({ rule: 'NOT_ASSIGNEE' }));
  });

  it('takes the answer from the submitting organisation only, and only when one is asked', async () => {
    const opened = (await start(asking)).state;
    expect(() => answer(opened, at(1))).toThrow(expect.objectContaining({ rule: 'STEP_NOT_OPEN' }));
    const paused = ask(opened, at(1)).state;
    const input = { stepId: stepOf(paused, 'review').id, replyRef: REPLY };

    expect(() =>
      answerClarification(
        paused,
        { ...input, actorId: 'stranger', actorOrganisationId: 'org-b' },
        asking,
        makeDeps(),
      ),
    ).toThrow(expect.objectContaining({ rule: 'NOT_SUBMITTER' }));
    expect(() =>
      answerClarification(
        paused,
        { ...input, ...author, replyRef: 'nonsense' },
        asking,
        makeDeps(),
      ),
    ).toThrow(expect.objectContaining({ rule: 'REFERENCE_INVALID' }));
  });

  it('refuses a template that pauses on a question no step may ask', () => {
    const wrong = definition(
      serial(
        step('review', {
          sla: {
            due: { unit: 'hours', amount: 10 },
            reminders: [],
            escalation: [],
            pauseOn: ['request_clarification'],
          },
        }),
      ),
    );

    expect(() => validateDefinition(wrong)).toThrow(
      expect.objectContaining({ rule: 'TEMPLATE_INVALID' }),
    );
  });

  it('gives no new date to a timer that was already due when the clock stopped', async () => {
    // Deemed at hour 12, and the tick has not run it yet when the question is put at hour 13.
    const deeming = definition(
      serial(
        step('review', {
          clarification: { max: 1 },
          allowDeemed: true,
          sla: {
            due: { unit: 'hours', amount: 10 },
            reminders: [],
            escalation: [],
            deemedAfter: { unit: 'hours', amount: 2 },
            pauseOn: ['request_clarification'],
          },
        }),
      ),
      { deemedBasis: 'template' },
    );
    const opened = (await start(deeming)).state;

    const resumed = answer(ask(opened, at(13), deeming).state, at(40)).state;

    // Still the old moments: the tick judges them as late, as it would have without the question.
    expect(fireTimes(resumed)).toEqual([
      ['breach', 'pending', at(10)],
      ['deemed', 'pending', at(12)],
    ]);
  });

  it('closes the open question when an already due timer decides the step', async () => {
    const deeming = definition(
      serial(
        step('review', {
          clarification: { max: 1 },
          allowDeemed: true,
          sla: {
            due: { unit: 'hours', amount: 10 },
            reminders: [],
            escalation: [],
            deemedAfter: { unit: 'hours', amount: 2 },
            pauseOn: ['request_clarification'],
          },
        }),
      ),
      { deemedBasis: 'template' },
    );
    const asked = ask((await start(deeming)).state, at(13), deeming).state;
    const due = asked.timers.find((timer) => timer.kind === 'deemed');

    const fired = await fireTimer(asked, deeming, due?.id ?? '', makeDeps({ now: at(13) }));

    const decided = stepOf(fired.state, 'review');
    expect(decided).toMatchObject({ status: 'decided', awaitingSince: null });
    expect(decided.dueAt).not.toBeNull();
  });

  it('counts each later timer in its own unit from the new due moment', async () => {
    const mixed = definition(
      serial(
        step('review', {
          clarification: { max: 1 },
          sla: {
            due: { unit: 'hours', amount: 10 },
            reminders: [],
            escalation: [{ role: 'manager', after: { unit: 'working_days', amount: 1 } }],
            pauseOn: ['request_clarification'],
          },
        }),
      ),
    );
    const calendar = tenantBusinessCalendar(defaultWorkingCalendar());
    const opened = (await start(mixed, { calendar })).state;
    const stepId = stepOf(opened, 'review').id;
    const paused = requestClarification(
      opened,
      mixed,
      { stepId, ...reviewer, comment: 'Which grid line?' },
      makeDeps({ now: at(4), calendar }),
    ).state;

    // Answered on a Friday: a working day after the new due moment is Monday, not Saturday.
    const resumed = answerClarification(
      paused,
      { stepId, ...author, replyRef: REPLY },
      mixed,
      makeDeps({ now: at(96), calendar }),
    ).state;

    expect(fireTimes(resumed)).toEqual([
      ['breach', 'pending', at(102)],
      ['escalation', 'pending', at(174)],
    ]);
  });
});
