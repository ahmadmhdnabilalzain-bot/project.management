import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  decide,
  openStep,
  read,
  run,
  sentForReview,
  startStory,
  stopStory,
  userOf,
  type Person,
} from './submittal-story.fixture.js';

/** A reviewer asks the submitter, the clock stops, the answer starts it again (ADR-0014 D3). */

const QUESTION = 'Which slip class does the data sheet claim?';
const ANSWER = 'Class R10, on page 3 of the revised data sheet.';

const OK = 200;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const CONFLICT = 409;
const REFUSED_BY_RULE = 422;

let submittal: string;

beforeAll(async () => {
  await startStory();
  submittal = await sentForReview();
  expect((await decide('checker', submittal, { outcome: 'approved' })).statusCode).toBe(OK);
});

afterAll(stopStory);

const ask = async (who: Person, question = QUESTION) => {
  const step = await openStep('resident', submittal);
  return call(who, 'POST', `/workflow/steps/${step.stepId}/clarifications`, {
    body: { question },
    version: step.rowVersion,
  });
};

const answerIt = async (who: Person, answer = ANSWER) => {
  const { stepId } = await openStep('resident', submittal);
  return call(who, 'POST', `/submittals/${submittal}/clarification-answers`, {
    body: { stepId, answer },
  });
};

const consultantStep = async (who: Person) =>
  (await read(who, submittal)).reviewSteps.find((step) => step.stepKey === 'consultantReview');

const itemsOf = async (who: Person): Promise<number> =>
  (await run(`select 1 from work_item where owner_user_id = $1 and status = 'open'`, [userOf(who)]))
    .rows.length;

const pausedTimers = async (): Promise<number> =>
  (await run(`select 1 from grt_workflow_timer where status = 'paused'`, [])).rows.length;

describe('a question to the submitter', () => {
  it('is offered to the reviewer alone', async () => {
    expect(await consultantStep('resident')).toMatchObject({ mayAsk: true, mayAnswer: false });
    const others = await Promise.all((['engineer', 'developer'] as const).map(consultantStep));
    others.forEach((step) => {
      expect(step).toMatchObject({ mayAsk: false, mayAnswer: false });
    });
  });

  it('is refused from everybody who may not decide the step', async () => {
    const answers = await Promise.all(
      (['engineer', 'developer', 'stranger'] as const).map((who) => ask(who)),
    );
    expect(answers.map((answer) => answer.statusCode)).toEqual([FORBIDDEN, FORBIDDEN, NOT_FOUND]);
  });

  it('is refused when empty', async () => {
    expect((await ask('resident', '   ')).statusCode).toBe(BAD_REQUEST);
  });

  it('carries no amount, as a question or as an answer', async () => {
    const amount = 'Add AED 12,000 for the extra tiles.';
    const asked = await ask('resident', amount);
    const answered = await answerIt('engineer', amount);

    expect(asked.json(), asked.body).toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(answered.json(), answered.body).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it('cannot be answered before it is asked', async () => {
    const early = await answerIt('engineer');
    expect(early.statusCode, early.body).toBe(CONFLICT);
  });

  it('stops the clock and hands the step to the submitter', async () => {
    const asked = await ask('resident');

    expect(asked.statusCode, asked.body).toBe(OK);
    expect(await pausedTimers()).toBeGreaterThan(0);
    expect(await itemsOf('resident')).toBe(0);
    expect(await itemsOf('engineer')).toBe(1);
    expect(await consultantStep('engineer')).toMatchObject({
      awaitingSince: expect.any(String) as string,
      mayAnswer: true,
      clarifications: [{ question: QUESTION, answer: null }],
    });
    expect(await consultantStep('resident')).toMatchObject({
      mayAsk: false,
      mayAnswer: false,
      clarifications: [{ question: QUESTION }],
    });
  });

  it('tells a third company that an answer is awaited, and neither text', async () => {
    const seen = await call('developer', 'GET', `/submittals/${submittal}`);
    expect(seen.body).not.toContain(QUESTION);
    expect(await consultantStep('developer')).toMatchObject({
      awaitingSince: expect.any(String) as string,
      clarifications: [],
    });
  });

  it('is refused a second time while the first waits', async () => {
    const again = await ask('resident');
    expect(again.statusCode, again.body).toBe(REFUSED_BY_RULE);
    expect(again.json()).toMatchObject({ code: 'OUTCOME_NOT_ALLOWED' });
  });

  it('is answered by the submitting company alone', async () => {
    const answers = await Promise.all(
      (['resident', 'developer', 'stranger'] as const).map((who) => answerIt(who)),
    );
    expect(answers.map((answer) => answer.statusCode)).toEqual([FORBIDDEN, FORBIDDEN, NOT_FOUND]);
    const unknown = await call(
      'engineer',
      'POST',
      `/submittals/${submittal}/clarification-answers`,
      {
        body: { stepId: randomUUID(), answer: ANSWER },
      },
    );
    expect(unknown.statusCode, unknown.body).toBe(NOT_FOUND);
  });

  it('is answered, and the reviewer has the step and the clock again', async () => {
    const answered = await answerIt('engineer');

    expect(answered.statusCode, answered.body).toBe(OK);
    expect(await pausedTimers()).toBe(0);
    expect(await itemsOf('resident')).toBe(1);
    expect(await itemsOf('engineer')).toBe(0);
    const both = await Promise.all((['resident', 'engineer'] as const).map(consultantStep));
    const told = { awaitingSince: null, mayAnswer: false };
    both.forEach((step) => {
      expect(step).toMatchObject({
        ...told,
        clarifications: [{ question: QUESTION, answer: ANSWER }],
      });
    });
    expect((await call('developer', 'GET', `/submittals/${submittal}`)).body).not.toContain(ANSWER);
    const { rows } = await run(
      `select action from audit_event where action like 'workflow.clarification%' order by action`,
      [],
    );
    expect(rows).toEqual([
      { action: 'workflow.clarification_answered' },
      { action: 'workflow.clarification_requested' },
    ]);
  });

  it('is not offered a second time in the cycle, and the step is still decided', async () => {
    expect(await consultantStep('resident')).toMatchObject({ mayAsk: false });
    const again = await ask('resident');
    expect(again.statusCode, again.body).toBe(REFUSED_BY_RULE);
    expect(again.json()).toMatchObject({ code: 'CLARIFICATION_LIMIT_REACHED' });
    expect((await decide('resident', submittal, { outcome: 'approved' })).statusCode).toBe(OK);
  });
});
