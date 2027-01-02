/**
 * The threads of a blocker through their routes, signed in as each party and as ones refused: the
 * shared thread is for whoever the register shows the blocker to, and an internal thread is its
 * company's alone (ADR-0020 D3a).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN } from './support/auth-session-harness.js';
import {
  call,
  client,
  consultant,
  contractor,
  outsider,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
} from './support/chat-session.js';

const LOCATION = randomUUID();
const ELSEWHERE = randomUUID();
/** Holds the register's permissions, and is not shown the blocker. */
let bystander: Signed;
let blocker: string;

beforeAll(async () => {
  await startChatSession();
  await run(`update projects set code = 'TWR' where id = $1`, [PROJECT]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4),
            ($5, $2, $3, 'plot', 'TB', 'Tower B', '/TB', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, contractor.person.userId, ELSEWHERE],
  );
  await run(
    `update project_member_roles set role_key = 'resident_engineer' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [consultant.person.userId],
  );
  bystander = await engineer('Bystander');
  await limitTo(bystander, [ELSEWHERE]);
  blocker = await raised();
});
afterAll(stopChatSession);

/**
 * A resident engineer sees the blockers of the places their role names. Naming another place
 * takes this one out of the register for them, whatever their company is.
 */
async function limitTo({ person }: Signed, locations: 'all' | readonly string[]): Promise<void> {
  await run(
    `update project_member_roles set abac_conditions = $2
      where project_member_id in (select id from project_members where user_id = $1)`,
    [person.userId, JSON.stringify({ disciplines: ['STR'], locations })],
  );
}

const engineer = (name: string) => signedIn(name, 'lead_consultant', PROJECT, 'resident_engineer');

async function raised(): Promise<string> {
  const created = await contractor.browser.request(
    'POST',
    `/api/v1/projects/${PROJECT}/blockers`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    {
      clientId: randomUUID(),
      blockedOrgId: contractor.person.organisationId,
      blockingOrgId: consultant.person.organisationId,
      reasonCategory: 'preceding_work',
      titleEn: 'Ceiling not ready',
      locationId: LOCATION,
      neededBy: '2099-01-01',
      impactLevel: 'high',
      source: { kind: 'manual' },
    },
  );
  expect(created.statusCode, created.body).toBe(201);
  return created.json<{ blockerId: string }>().blockerId;
}

type Scope = 'shared' | 'internal';
const threads = (id: string) => `/records/blocker/${id}/threads`;

const post = (who: Signed, id: string, scope: Scope, body: string, key: string = randomUUID()) =>
  call(
    who,
    'POST',
    `${threads(id)}/${scope}/messages`,
    { body, clientMsgId: randomUUID() },
    { 'idempotency-key': `"${key}"` },
  );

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
