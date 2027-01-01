/**
 * Who is told about a request for information and in whose My Work it waits (M02-9a), with the
 * real application and the real planner.
 */
import type { RfiDetail, WorkItemListResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { backdate } from '../support/backdate.js';
import {
  BASE,
  call,
  deliver,
  fixture,
  join,
  run,
  startWorld,
  stopWorld,
  users,
  type Person,
} from '../support/submittal-world.js';

beforeAll(async () => {
  await startWorld();
  await join('manager');
});
afterAll(stopWorld);

type Verb = 'issue' | 'request-clarification' | 'reply' | 'answer' | 'close' | 'void';
const BODIES: Partial<Record<Verb, object>> = {
  'request-clarification': { body: 'Which corridor?', lang: 'en' },
  reply: { body: 'The east one.', lang: 'en' },
  answer: { body: 'Keep 2700.', lang: 'en' },
  void: { reason: 'Raised twice.' },
};

async function draft(): Promise<string> {
  const response = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject: 'Ceiling height, corridor L7',
      question: 'Which height governs?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RfiDetail>().id;
}

async function move(who: Person, id: string, verb: Verb): Promise<void> {
  const read = await call(who, 'GET', `${BASE}/rfis/${id}`);
  const body = BODIES[verb];
  const response = await call(who, 'POST', `${BASE}/rfis/${id}/${verb}`, {
    version: read.json<RfiDetail>().rowVersion,
    ...(body === undefined ? {} : { body }),
  });
  expect(response.statusCode, response.body).toBe(200);
  await deliver();
}

async function sent(): Promise<string> {
  const id = await draft();
  await move('engineer', id, 'issue');
  return id;
}

/** Who has a row for this request, by type. */
async function told(id: string, typeKey: string): Promise<string[]> {
  const { rows } = await run<{ recipient_user_id: string }>(
    'select recipient_user_id from notification where record_id = $1 and type_key = $2',
    [id, typeKey],
  );
  const names = new Map([...users].map(([name, user]) => [user, name]));
  return rows.map((row) => names.get(row.recipient_user_id) ?? row.recipient_user_id).sort();
}

async function work(who: Person, id: string) {
  const response = await call(who, 'GET', '/api/v1/me/work-items?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return response
    .json<WorkItemListResponse>()
    .data.filter((item) => item.record.id === id)
    .map(({ kind, overdue, dueAt }) => ({ kind, overdue, due: dueAt !== null }));
}

const EVERYBODY: readonly Person[] = [
  'engineer',
  'checker',
  'manager',
  'resident',
  'mechanical',
  'rival',
  'developer',
];

async function waitsOnlyFor(id: string, expected: Partial<Record<Person, string>>): Promise<void> {
  for (const who of EVERYBODY) {
    const kinds = (await work(who, id)).map((item) => item.kind);
    expect(kinds, who).toEqual(expected[who] === undefined ? [] : [expected[who]]);
  }
}

describe('a request for information', () => {
  it('that is a draft tells nobody and waits for nobody', async () => {
    const id = await draft();
    await deliver();

    await waitsOnlyFor(id, {});
  });

  it('that is sent tells those who may answer, of that trade, and waits for them', async () => {
    const id = await sent();

    expect(await told(id, 'rfi.sent')).toEqual(['resident']);
    await waitsOnlyFor(id, { resident: 'rfiAnswer' });
    expect(await work('resident', id)).toEqual([{ kind: 'rfiAnswer', overdue: false, due: true }]);

    await backdate(
      fixture.postgres.adminPool,
      `update rfis set due_on = current_date - 2 where id = $1`,
      [id],
    );
    expect(await work('resident', id)).toEqual([{ kind: 'rfiAnswer', overdue: true, due: true }]);
  });

  it('asked back waits for who may reply, and returns after the reply', async () => {
    const id = await sent();

    await move('resident', id, 'request-clarification');

    const mayReply = ['checker', 'engineer', 'manager'];
    expect(await told(id, 'rfi.clarification_requested')).toEqual(mayReply);
    await waitsOnlyFor(id, { engineer: 'rfiReply', checker: 'rfiReply', manager: 'rfiReply' });

    await move('engineer', id, 'reply');

    expect(await told(id, 'rfi.replied')).toEqual(['resident']);
    await waitsOnlyFor(id, { resident: 'rfiAnswer' });
  });

  it('answered tells the company that asked and waits for who may close it', async () => {
    const id = await sent();

    await move('resident', id, 'answer');

    expect(await told(id, 'rfi.answered')).toEqual(['checker', 'engineer', 'manager']);
    await waitsOnlyFor(id, { manager: 'rfiClose' });

    await move('manager', id, 'close');

    await waitsOnlyFor(id, {});
  });

  it('withdrawn tells who was to answer', async () => {
    const id = await sent();

    await move('manager', id, 'void');

    expect(await told(id, 'rfi.voided')).toEqual(['resident']);
    await waitsOnlyFor(id, {});
  });

  it('shows a reader its number and subject, never the question', async () => {
    const id = await sent();

    const response = await call('resident', 'GET', '/api/v1/me/notifications?limit=50');

    const notice = response
      .json<{ data: { record: { id: string; title: string; deepLink: string } }[] }>()
      .data.find((entry) => entry.record.id === id);
    expect(notice?.record).toMatchObject({
      title: 'Ceiling height, corridor L7',
      deepLink: `/projects/${IDS.projectA1}/document-control/rfis/${id}`,
    });
    expect(response.body).not.toContain('Which height governs?');
  });
});
