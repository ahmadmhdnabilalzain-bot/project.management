/**
 * The threads of a blocker through their routes, signed in as each party and as ones refused: the
 * shared thread is for whoever the register shows the blocker to, and an internal thread is its
 * company's alone (ADR-0020 D3a).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  client,
  consultant,
  contractor,
  outsider,
  run,
  type Signed,
} from './support/chat-session.js';

import {
  ELSEWHERE,
  blocker,
  bystander,
  engineer,
  limitTo,
  raised,
  post,
  threads,
  type Scope,
  startBlockerThreads,
  stopBlockerThreads,
} from './support/blocker-threads.js';

beforeAll(startBlockerThreads);
afterAll(stopBlockerThreads);

const messages = (who: Signed, id: string, scope: Scope, query = '') =>
  call(who, 'GET', `${threads(id)}/${scope}/messages${query}`);

interface Listed {
  readonly items: readonly { body: string; senderName: string; seq: number }[];
}
const bodies = async (who: Signed, id: string, scope: Scope) =>
  (await messages(who, id, scope)).json<Listed>().items.map((one) => one.body);

interface Threads {
  readonly items: readonly { scope: Scope; lastSeq: number; unread: number }[];
}
const standing = async (who: Signed, id: string, scope: Scope) =>
  (await call(who, 'GET', threads(id))).json<Threads>().items.find((one) => one.scope === scope);

describe('the shared thread of a blocker', () => {
  it('starts empty, and is written in and read by every party that sees the blocker', async () => {
    const id = await raised();
    expect((await call(client, 'GET', threads(id))).json()).toMatchObject({
      items: [
        { scope: 'shared', lastSeq: 0, unread: 0 },
        { scope: 'internal', lastSeq: 0, unread: 0 },
      ],
    });

    for (const [who, body] of [
      [contractor, 'We cannot start the ceiling.'],
      [consultant, 'Drawing follows tomorrow.'],
      [client, 'Noted.'],
    ] as const) {
      expect((await post(who, id, 'shared', body)).statusCode).toBe(201);
    }

    const seen = (await messages(client, id, 'shared')).json<Listed>();
    expect(seen.items).toMatchObject([
      { seq: 1, senderName: 'Contractor', organisationName: 'Org' },
      { seq: 2, senderName: 'Consultant' },
      { seq: 3, senderName: 'Client' },
    ]);
  });

  it('counts what each person has not read, and never moves the mark back', async () => {
    const id = await raised();
    await post(contractor, id, 'shared', 'one');
    await post(contractor, id, 'shared', 'two');

    expect(await standing(contractor, id, 'shared')).toMatchObject({ lastSeq: 2, unread: 0 });
    expect(await standing(consultant, id, 'shared')).toMatchObject({ unread: 2 });
    const read = `${threads(id)}/shared/read`;
    await call(consultant, 'POST', read, { lastReadSeq: 99 });
    expect((await call(consultant, 'POST', read, { lastReadSeq: 1 })).json()).toMatchObject({
      lastReadSeq: 2,
      unread: 0,
    });
  });

  it('writes a message once for a key, and gives the changes since a number', async () => {
    const id = await raised();
    const key = randomUUID();
    const first = await call(
      contractor,
      'POST',
      `${threads(id)}/shared/messages`,
      { body: 'once', clientMsgId: key },
      { 'idempotency-key': `"${key}"` },
    );
    const again = await call(
      contractor,
      'POST',
      `${threads(id)}/shared/messages`,
      { body: 'once', clientMsgId: key },
      { 'idempotency-key': `"${key}"` },
    );
    await post(consultant, id, 'shared', 'later');

    expect([first.statusCode, again.statusCode]).toEqual([201, 201]);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await bodies(client, id, 'shared')).toEqual(['once', 'later']);
    expect((await messages(client, id, 'shared', '?changedAfter=1')).json()).toMatchObject({
      items: [{ body: 'later' }],
      more: false,
    });
  });
});

describe('the internal thread of a company', () => {
  it('is its own: no other company reads it, and each has one apart', async () => {
    const id = await raised();
    await post(contractor, id, 'internal', 'Claim the delay.');
    await post(consultant, id, 'internal', 'Check their dates.');

    expect(await bodies(contractor, id, 'internal')).toEqual(['Claim the delay.']);
    expect(await bodies(consultant, id, 'internal')).toEqual(['Check their dates.']);
    expect(await bodies(client, id, 'internal')).toEqual([]);
    expect(await standing(client, id, 'internal')).toMatchObject({ lastSeq: 0, unread: 0 });
    expect(await bodies(contractor, id, 'shared')).toEqual([]);
  });
});

describe('money', () => {
  const AMOUNT = 'We will charge AED 12,500 for the delay.';

  it('is refused in the shared thread, which the client reads, and nothing is kept', async () => {
    const id = await raised();

    const refused = await post(contractor, id, 'shared', AMOUNT);

    expect(refused.statusCode, refused.body).toBe(422);
    expect(await bodies(client, id, 'shared')).toEqual([]);
  });

  it("is taken in a company's own thread", async () => {
    const id = await raised();

    expect((await post(contractor, id, 'internal', AMOUNT)).statusCode).toBe(201);
  });
});

const everyRoute = async (who: Signed, id: string) =>
  Promise.all(
    [
      call(who, 'GET', threads(id)),
      messages(who, id, 'shared'),
      post(who, id, 'shared', 'let me in'),
      post(who, id, 'internal', 'let me in'),
      call(who, 'POST', `${threads(id)}/shared/read`, { lastReadSeq: 1 }),
    ].map(async (response) => (await response).statusCode),
  );

describe('who is refused', () => {
  it('a person the register does not show the blocker to finds nothing, and leaves nothing', async () => {
    const id = await raised();

    expect(await everyRoute(bystander, id)).toEqual([404, 404, 404, 404, 404]);
    const { rows } = await run(
      `select 1 from chat_thread_wsh where record_id = $1
       union all select 1 from chat_thread_prv where record_id = $1`,
      [id],
    );
    expect(rows).toEqual([]);
  });

  it('a person of another project finds nothing', async () => {
    expect(await everyRoute(outsider, blocker)).toEqual([404, 404, 404, 404, 404]);
  });

  it('a record that is not there, or of a kind without threads', async () => {
    expect((await call(contractor, 'GET', threads(randomUUID()))).statusCode).toBe(404);
    expect((await call(contractor, 'GET', `/records/drawing/${blocker}/threads`)).statusCode).toBe(
      400,
    );
  });

  it('whoever loses sight of the blocker loses its threads, also on a repeated key', async () => {
    const id = await raised();
    const leaver = await engineer('Leaver');
    const key = randomUUID();
    const sent = { body: 'while I could', clientMsgId: key };
    const send = () =>
      call(leaver, 'POST', `${threads(id)}/shared/messages`, sent, {
        'idempotency-key': `"${key}"`,
      });
    expect((await send()).statusCode).toBe(201);

    await limitTo(leaver, [ELSEWHERE]);

    expect((await send()).statusCode).toBe(404);
    expect((await messages(leaver, id, 'shared')).statusCode).toBe(404);
  });

  it('a suspended company reads and does not write', async () => {
    const id = await raised();
    await post(consultant, id, 'shared', 'still readable');
    const paused = await engineer('Paused');
    await run(`update participants set status = 'suspended' where id = $1`, [
      paused.person.participantId,
    ]);

    expect(await bodies(paused, id, 'shared')).toEqual(['still readable']);
    expect((await post(paused, id, 'shared', 'me too')).statusCode).toBe(403);
  });
});

describe('what is kept', () => {
  it('records once that a thread was opened', async () => {
    const id = await raised();
    await post(contractor, id, 'shared', 'one');
    await post(consultant, id, 'shared', 'two');

    const { rows } = await run(
      `select 1 from audit_event e join chat_thread_wsh t on t.id = e.record_id
        where e.action = 'chat.thread_created' and t.record_id = $1`,
      [id],
    );

    expect(rows).toHaveLength(1);
  });
});
