/**
 * What a sender does with a hint, with real sessions: set it aside, mark it dealt with, say whether
 * it was useful. A hint on a draft never becomes a comment, and no other company can reach it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  ask,
  base,
  deliver,
  draft,
  get,
  headers,
  run,
  startHintWorld,
  stopHintWorld,
  switchOn,
  who,
} from './hint-run.fixture.js';

beforeAll(async () => {
  await startHintWorld();
  await switchOn();
});
afterAll(stopHintWorld);

interface Hint {
  readonly id: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly myVerdict: string | null;
}

/** A hint of the contractor on a draft of its own. */
async function hint(): Promise<Hint> {
  const revisionId = await draft(who('consultant').organisationId);
  const asked = await ask('contractor', revisionId);
  expect(asked.statusCode, asked.body).toBe(200);
  await deliver(asked.json<{ data: { id: string }[] }>().data[0]?.id ?? '');
  const list = await get('contractor', `${base}/ai-hints?submittalRevisionId=${revisionId}`);
  const [first] = list.json<{ data: Hint[] }>().data;
  if (!first) throw new Error('No hint.');
  return first;
}

const act = async (
  name: string,
  hintId: string,
  action: string,
  options: { version?: number; body?: object } = {},
) =>
  (await as(name)).request(
    'POST',
    `${base}/ai-hints/${hintId}/${action}`,
    {
      ...headers,
      ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
      'idempotency-key': `"${randomUUID()}"`,
    },
    undefined,
    options.body,
  );

describe('what a sender does with a hint', () => {
  it('sets it aside once, and keeps the verdict without any words', async () => {
    const shown = await hint();
    expect(shown).toMatchObject({ status: 'shown', rowVersion: 1, myVerdict: null });

    const unversioned = await act('contractor', shown.id, 'dismiss');
    expect(unversioned.statusCode, unversioned.body).toBe(428);
    const done = await act('contractor', shown.id, 'dismiss', { version: 1 });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ status: 'dismissed', rowVersion: 2 });

    const stale = await act('contractor', shown.id, 'dismiss', { version: 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    const again = await act('contractor', shown.id, 'address', { version: 2 });
    expect(again.statusCode, again.body).toBe(422);
    expect(again.json()).toMatchObject({ code: 'AI_HINT_NOT_ACTIONABLE' });
    const { rows } = await run(
      'select verdict, reason_code from ai_hint_feedback where hint_id = $1',
      [shown.id],
    );
    expect(rows).toEqual([{ verdict: 'dismissed', reason_code: null }]);
  });

  it('marks it dealt with', async () => {
    const shown = await hint();

    const done = await act('contractor', shown.id, 'address', { version: 1 });

    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ status: 'addressed', rowVersion: 2 });
  });

  it('keeps the latest verdict of a person, one row each', async () => {
    const shown = await hint();

    await act('contractor', shown.id, 'feedback', { body: { verdict: 'useful' } });
    const last = await act('contractor', shown.id, 'feedback', {
      body: { verdict: 'wrong', reasonCode: 'wrong_clause' },
    });

    expect(last.statusCode, last.body).toBe(200);
    expect(last.json()).toMatchObject({ myVerdict: 'wrong', status: 'shown', rowVersion: 1 });
    const { rows } = await run('select verdict from ai_hint_feedback where hint_id = $1', [
      shown.id,
    ]);
    expect(rows).toEqual([{ verdict: 'wrong' }]);
    const words = await act('contractor', shown.id, 'feedback', {
      body: { verdict: 'wrong', comment: 'The clear width is 900.' },
    });
    expect(words.statusCode, words.body).toBe(400);
  });

  it('never turns a sender’s hint into a review comment', async () => {
    const shown = await hint();

    const response = await act('contractor', shown.id, 'adopt', {
      version: 1,
      body: { body: 'Check the clear width.', lang: 'en' },
    });

    expect([403, 422], response.body).toContain(response.statusCode);
    const { rows } = await run('select count(*)::int as drafts from review_comment_drafts');
    expect(rows).toEqual([{ drafts: 0 }]);
  });

  it('is out of reach for every other company, on every action', async () => {
    const shown = await hint();
    const requests = [
      ['dismiss', { version: 1 }],
      ['address', { version: 1 }],
      ['feedback', { body: { verdict: 'useful' } }],
      ['adopt', { version: 1, body: { body: 'Seen.', lang: 'en' } }],
    ] as const;

    for (const name of ['consultant', 'administrator']) {
      for (const [action, options] of requests) {
        const response = await act(name, shown.id, action, options);
        expect([403, 404], `${name} ${action}: ${response.body}`).toContain(response.statusCode);
      }
    }
    const { rows } = await run('select status, row_version from ai_hints where id = $1', [
      shown.id,
    ]);
    expect(rows).toEqual([{ status: 'shown', row_version: 1 }]);
  });
});
