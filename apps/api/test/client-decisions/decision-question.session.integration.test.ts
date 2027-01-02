/** The question back, with real sessions: who may ask and reply, how often, and what closes it. */
import { randomUUID } from 'node:crypto';
import type { DecisionDetail, DecisionUpdateList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  type Person,
  startStoryWith,
  stopStory,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

const BASE = '/client-decisions';

async function sent(): Promise<DecisionDetail> {
  const made = await call('manager', 'POST', BASE, {
    body: {
      titleEn: `Floor finish ${randomUUID()}`,
      category: 'finish_selection',
      responseKind: 'answer',
      lang: 'en',
      addressedOrganisationId: IDS.client,
      dueDate: '2099-03-01',
      dueReasonCode: 'no_programme_link',
      description: 'Which one?',
      effectAreas: ['programme'],
      lateEffectText: 'The floor waits.',
      lateEffectLang: 'en',
    },
  });
  expect(made.statusCode, made.body).toBe(201);
  return ok('manager', made.json<DecisionDetail>(), 'submit', {});
}

const step = (who: Person, decision: DecisionDetail, name: string, body: object) =>
  call(who, 'POST', `${BASE}/${decision.id}/${name}`, { body, version: decision.rowVersion });

async function ok(who: Person, decision: DecisionDetail, name: string, body: object) {
  const response = await step(who, decision, name, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DecisionDetail>();
}

async function refused(who: Person, decision: DecisionDetail, name: string, body: object) {
  const response = await step(who, decision, name, body);
  return [response.statusCode, response.json<{ code?: string }>().code];
}

const history = async (who: Person, id: string) =>
  (await call(who, 'GET', `${BASE}/${id}/updates`)).json<DecisionUpdateList>().data;

const QUESTION = { question: 'Is the stone honed or polished?' };
const REPLY = { reply: 'Honed.' };

beforeAll(() => startStoryWith());
afterAll(stopStory);

describe('a question back', () => {
  it('is asked by the company asked only, and replied to by the company that asked', async () => {
    const decision = await sent();
    expect(await refused('manager', decision, 'question', QUESTION)).toEqual([403, 'FORBIDDEN']);
    expect(await refused('manager', decision, 'reply', REPLY)).toEqual([
      422,
      'DECISION_NO_QUESTION',
    ]);

    const asked = await ok('developer', decision, 'question', QUESTION);
    expect(asked).toMatchObject({ status: 'open', dueDate: '2099-03-01' });
    expect(asked.questionOpenSince).not.toBeNull();
    expect((await refused('developer', asked, 'reply', REPLY))[0]).toBe(403);

    const seen = (await call('manager', 'GET', `${BASE}/${decision.id}`)).json<DecisionDetail>();
    const replied = await ok('manager', seen, 'reply', REPLY);
    expect(replied.questionOpenSince).toBeNull();

    for (const who of ['manager', 'developer'] as const) {
      expect((await history(who, decision.id)).slice(-2), who).toMatchObject([
        { kind: 'clarification_requested', body: QUESTION.question, bodyLang: 'en' },
        { kind: 'replied', body: REPLY.reply, organisationId: IDS.contractor },
      ]);
    }
    // One question each time the decision is sent.
    const again = (await call('developer', 'GET', `${BASE}/${decision.id}`)).json<DecisionDetail>();
    expect(await refused('developer', again, 'question', QUESTION)).toEqual([
      422,
      'DECISION_QUESTION_ASKED',
    ]);
  });

  it('is closed by sending the decision back, and may be asked again once it is sent again', async () => {
    const asked = await ok('developer', await sent(), 'question', QUESTION);
    const returned = await ok('developer', asked, 'return', { comment: 'Show a darker stone.' });
    expect(returned.questionOpenSince).toBeNull();
    const read = (await call('manager', 'GET', `${BASE}/${asked.id}`)).json<DecisionDetail>();
    const resent = await ok('manager', read, 'submit', {});
    expect((await ok('developer', resent, 'question', QUESTION)).questionOpenSince).not.toBeNull();
  });

  it('is closed by a withdrawal', async () => {
    const asked = await ok('developer', await sent(), 'question', QUESTION);
    const read = (await call('manager', 'GET', `${BASE}/${asked.id}`)).json<DecisionDetail>();
    const withdrawn = await ok('manager', read, 'withdraw', { reason: 'No longer needed.' });
    expect(withdrawn.questionOpenSince).toBeNull();
    expect((await refused('manager', withdrawn, 'reply', REPLY))[1]).toBe('DECISION_NOT_OPEN');
  });

  it('holds no amount', async () => {
    const [status] = await refused('developer', await sent(), 'question', {
      question: 'Is AED 5,000 enough?',
    });
    expect(status).toBe(422);
  });
});
