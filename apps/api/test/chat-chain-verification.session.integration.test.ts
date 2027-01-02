/**
 * The nightly verification of chat's hash chains (ADR-0020 D2): what a person with write access to
 * the database changes is found, named by chain and place, and never printed.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  chatChainJob,
  ChatChainFailedError,
  verifyChatChains,
} from '../src/modules/chat/verify/chat-chain.job.js';
import type { Database } from '../src/platform/database/database.js';
import { ORIGIN } from './support/auth-session-harness.js';
import {
  call,
  client,
  contractor,
  conversationOf,
  database,
  fixture,
  post,
  PROJECT,
  run,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
  consultant,
} from './support/chat-session.js';
import { keyPort } from './support/signature-commit.js';

const SECRET_TEXT = 'the slab pour moves to Thursday';
const LOCATION = randomUUID();

let auditor: Database;
let thread: string;

interface Line {
  readonly fields: Record<string, unknown>;
  readonly message: string;
}
const lines: Line[] = [];
const record = (fields: object, message = '') => {
  lines.push({ fields: fields as Record<string, unknown>, message });
};
const logger = { info: record, warn: record, error: record };

const verify = (signal = new AbortController().signal, now = () => new Date()) =>
  verifyChatChains({ database, auditor, keys: keyPort, logger, now, batch: 2 }, signal);

interface Check {
  readonly fault: string | null;
  readonly fault_chain_no: string | null;
  readonly entries: string;
}

const checkOf = async (chain: string): Promise<Check | undefined> =>
  (
    await run<Check>(
      'select fault, fault_chain_no, entries from chat_chain_check where chain_id = $1',
      [chain],
    )
  ).rows[0];

/** As someone with write access to the database would: no trigger and no policy in the way. */
async function tamper(...statements: readonly [string, unknown[]][]): Promise<void> {
  const connection = await fixture.adminPool.connect();
  try {
    await connection.query('begin');
    await connection.query('set local session_replication_role = replica');
    for (const [text, values] of statements) {
      const { rowCount } = await connection.query(text, values);
      // A statement that matched nothing would make its test prove nothing.
      expect(rowCount, text).toBeGreaterThan(0);
    }
    await connection.query('commit');
  } finally {
    connection.release();
  }
}

let seats = 0;
/** A conversation of its own, with three messages. */
async function written(): Promise<string> {
  seats += 1;
  const writer = await signedIn(`Writer ${seats}`, 'lead_consultant');
  const id = await conversationOf(writer, client);
  for (const body of [SECRET_TEXT, 'second', 'third']) {
    expect((await post(writer, id, body)).statusCode).toBe(201);
  }
  return id;
}

async function blockerWithThread(): Promise<string> {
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
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, contractor.person.userId],
  );
  const raised = await contractor.browser.request(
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
  expect(raised.statusCode, raised.body).toBe(201);
  const { blockerId: id } = raised.json<{ blockerId: string }>();
  for (const body of ['first on the record', 'second on the record']) {
    const answer = await call(
      contractor,
      'POST',
      `/records/blocker/${id}/threads/internal/messages`,
      { body, clientMsgId: randomUUID() },
      { 'idempotency-key': `"${randomUUID()}"` },
    );
    expect(answer.statusCode, answer.body).toBe(201);
  }
  const { rows } = await run<{ id: string }>(`select id from chat_thread_prv`);
  return rows[0]?.id ?? '';
}

beforeAll(async () => {
  await startChatSession();
  auditor = fixture.createAuditorDatabase(2);
  thread = await blockerWithThread();
});
afterAll(stopChatSession);

describe('a chain nobody has touched', () => {
  it('passes, with edits and removals, and says when it was checked', async () => {
    const id = await written();
    const { rows } = await run<{ id: string; sender_user_id: string }>(
      'select id, sender_user_id from chat_message where conversation_id = $1 order by seq',
      [id],
    );
    const writer = await signedIn('Editor', 'lead_consultant');
    const other = await conversationOf(writer, client);
    const first = await post(writer, other, 'draft');
    const second = await post(writer, other, 'to be removed');
    const edited = await call(
      writer,
      'PATCH',
      `/messages/${first.json<{ id: string }>().id}`,
      { body: 'final' },
      { 'if-match': '"1"' },
    );
    const removed = await call(
      writer,
      'DELETE',
      `/messages/${second.json<{ id: string }>().id}`,
      undefined,
      { 'if-match': '"1"' },
    );
    expect([edited.statusCode, removed.statusCode]).toEqual([200, 200]);
    expect(rows).toHaveLength(3);

    const summary = await verify();

    expect(summary).toMatchObject({ broken: 0, errors: 0 });
    expect(await checkOf(id)).toMatchObject({ fault: null, entries: '3' });
    expect(await checkOf(other)).toMatchObject({ fault: null, entries: '4' });
    expect(await checkOf(thread)).toMatchObject({ fault: null, entries: '2' });
  });

  it('is checked again by the next run', async () => {
    const before = await run<{ at: Date }>('select max(checked_at) as at from chat_chain_check');

    await verify();

    const after = await run<{ at: Date }>('select min(checked_at) as at from chat_chain_check');
    expect(after.rows[0]?.at.getTime()).toBeGreaterThanOrEqual(before.rows[0]?.at.getTime() ?? 0);
  });
});

const REVISION = 'chat_message_revision';
const OF = 'conversation_id = $1 and chain_no =';
const withoutLast = (id: string): [string, unknown[]][] => [
  [`delete from chat_message where id = (select message_id from ${REVISION} where ${OF} 3)`, [id]],
  [`delete from ${REVISION} where ${OF} 3`, [id]],
];
const CASES: readonly [string, (id: string) => [string, unknown[]][], string, string | null][] = [
  [
    'a changed text',
    (id) => [[`update ${REVISION} set body = 'x' where ${OF} 2`, [id]]],
    'body',
    '2',
  ],
  [
    'a message taken out of the middle',
    (id) => [
      [
        `delete from chat_message where id = (select message_id from ${REVISION} where ${OF} 2)`,
        [id],
      ],
      [`delete from ${REVISION} where ${OF} 2`, [id]],
    ],
    'gap',
    '2',
  ],
  [
    'two entries swapped',
    (id) => [
      [`update ${REVISION} set chain_no = 99 where ${OF} 1`, [id]],
      [`update ${REVISION} set chain_no = 1 where ${OF} 2`, [id]],
      [`update ${REVISION} set chain_no = 2 where ${OF} 99`, [id]],
    ],
    'chain',
    '1',
  ],
  [
    'two messages shown in the other order',
    (id) => [
      [`update chat_message set seq = 99 where conversation_id = $1 and seq = 1`, [id]],
      [`update chat_message set seq = 1 where conversation_id = $1 and seq = 2`, [id]],
      [`update chat_message set seq = 2 where conversation_id = $1 and seq = 99`, [id]],
    ],
    'order',
    '1',
  ],
  ['the last message taken out', (id) => withoutLast(id), 'head', null],
  [
    'the last message taken out and the head moved back',
    (id) => [
      ...withoutLast(id),
      [
        `update chat_conversation set chain_head =
           (select chain_mac from ${REVISION} where ${OF} 2) where id = $1`,
        [id],
      ],
    ],
    'head',
    null,
  ],
  [
    'the last message taken out with head and entry counter moved back',
    (id) => [
      ...withoutLast(id),
      [
        `update chat_conversation set next_chain_no = 3, chain_head =
           (select chain_mac from ${REVISION} where ${OF} 2) where id = $1`,
        [id],
      ],
    ],
    'head',
    null,
  ],
  [
    'a head that is not the last seal',
    (id) => [[`update chat_conversation set chain_head = repeat('0', 64) where id = $1`, [id]]],
    'head',
    null,
  ],
  [
    'an entry counter that does not follow the last entry',
    (id) => [[`update chat_conversation set next_chain_no = 9 where id = $1`, [id]]],
    'head',
    null,
  ],
  [
    'an entry put in past the end of the chain',
    (id) => [
      [
        `insert into ${REVISION}
           (tenant_id, project_id, conversation_id, message_id, rev_no, body, chain_no, chain_mac,
            body_mac, created_at)
         select tenant_id, project_id, conversation_id, message_id, 1, 'x', 50, chain_mac,
                body_mac, created_at
           from ${REVISION} where ${OF} 1`,
        [id],
      ],
    ],
    'message',
    null,
  ],
  [
    'a message marked as removed without a trace',
    (id) => [
      [`update chat_message set deleted_at = now() where conversation_id = $1 and seq = 2`, [id]],
    ],
    'state',
    '2',
  ],
  [
    'a time changed on the message alone',
    (id) => [
      [
        `update chat_message set created_at = created_at - interval '1 day'
          where conversation_id = $1 and seq = 2`,
        [id],
      ],
    ],
    'message',
    '2',
  ],
  [
    'a message put in beside the chain',
    (id) => [
      [
        `insert into chat_message
           (id, tenant_id, project_id, conversation_id, seq, chain_no, chain_mac, body_mac,
            sender_user_id, sender_participant_id, client_msg_id, created_at, change_no,
            state_mac, mac_key_id)
         select gen_random_uuid(), tenant_id, project_id, conversation_id, 50, 50, chain_mac,
                body_mac, sender_user_id, sender_participant_id, gen_random_uuid(), created_at,
                50, state_mac, mac_key_id
           from chat_message where conversation_id = $1 and seq = 1`,
        [id],
      ],
    ],
    'message',
    null,
  ],
  [
    "a key that is not the tenant's",
    (id) => [
      [
        `update chat_message set mac_key_id = gen_random_uuid()
          where conversation_id = $1 and seq = 2`,
        [id],
      ],
    ],
    'key',
    '2',
  ],
];

describe('a chain somebody has changed', () => {
  it.each(CASES)('is found: %s', async (_name, changes, fault, chainNo) => {
    const id = await written();
    await tamper(...changes(id));
    lines.length = 0;

    const summary = await verify();

    expect(await checkOf(id)).toMatchObject({ fault, fault_chain_no: chainNo });
    expect(summary.broken).toBeGreaterThan(0);
    const alert = lines.find((line) => line.fields['chainId'] === id);
    expect(alert?.fields).toMatchObject({
      event: 'chat.chain.failed',
      code: 'CHAT_CHAIN_FAILED',
      chainKind: 'conversation',
      fault,
    });
    expect(JSON.stringify(lines)).not.toContain(SECRET_TEXT);
  });

  it('is found on a record thread too', async () => {
    await tamper([
      `update chat_thread_message_revision_prv set body = 'x' where thread_id = $1 and chain_no = 2`,
      [thread],
    ]);

    await verify();

    expect(await checkOf(thread)).toMatchObject({ fault: 'body', fault_chain_no: '2' });
  });
});

/** Sends one message, changes it through the API, and returns the state as it stood before. */
async function changed(method: 'PATCH' | 'DELETE'): Promise<[string, unknown[]]> {
  seats += 1;
  const writer = await signedIn(`Changer ${seats}`, 'lead_consultant');
  const conversation = await conversationOf(writer, client);
  const id = (await post(writer, conversation, 'first wording')).json<{ id: string }>().id;
  const { rows } = await run('select current_rev, state_mac from chat_message where id = $1', [id]);
  const answer = await call(
    writer,
    method,
    `/messages/${id}`,
    method === 'PATCH' ? { body: 'second wording' } : undefined,
    { 'if-match': '"1"' },
  );
  expect(answer.statusCode, answer.body).toBe(200);
  return [conversation, [id, rows[0]?.['current_rev'], rows[0]?.['state_mac']]];
}

describe('a change that puts an older state back', () => {
  it.each(['PATCH', 'DELETE'] as const)('is found after a %s', async (method) => {
    const [conversation, before] = await changed(method);
    await tamper([
      `update chat_message set current_rev = $2, state_mac = $3, edited_at = null,
         deleted_at = null, deleted_by = null where id = $1`,
      before,
    ]);

    await verify();

    expect(await checkOf(conversation)).toMatchObject({ fault: 'state' });
  });

  it('is found by the revision alone, with the edit mark left as it was', async () => {
    const [conversation, before] = await changed('PATCH');
    await tamper([
      'update chat_message set current_rev = $2, state_mac = $3 where id = $1',
      before,
    ]);

    await verify();

    expect(await checkOf(conversation)).toMatchObject({ fault: 'state' });
  });

  it.each([
    ['the edit mark taken off', 'PATCH', 'edited_at = null'],
    ['the edit mark moved', 'PATCH', 'edited_at = now()'],
    ['another named as the remover', 'DELETE', 'deleted_by = gen_random_uuid()'],
  ] as const)('is found with %s', async (_name, method, change) => {
    const [conversation, [id]] = await changed(method);
    await tamper([`update chat_message set ${change} where id = $1`, [id]]);

    await verify();

    expect(await checkOf(conversation)).toMatchObject({ fault: 'state' });
  });
});

describe('a message moved to another conversation', () => {
  it('is found in the chain its entries stayed in', async () => {
    const from = await written();
    const to = await written();
    await tamper([
      `update chat_message set conversation_id = $2, seq = 100
        where id = (select message_id from ${REVISION} where ${OF} 2)`,
      [from, to],
    ]);

    await verify();

    expect(await checkOf(from)).toMatchObject({ fault: 'message' });
  });
});

describe('a check row that claims a later time', () => {
  it('does not keep its chain from being verified', async () => {
    const id = await written();
    await verify();
    await tamper(
      [`update ${REVISION} set body = 'other' where ${OF} 2`, [id]],
      [`update chat_chain_check set checked_at = '2100-01-01' where chain_id = $1`, [id]],
    );

    await verify();

    expect(await checkOf(id)).toMatchObject({ fault: 'body' });
  });
});

describe('a run that meets trouble', () => {
  it('counts a chain it cannot read, and goes on with the others', async () => {
    const unreadable = await written();
    const readable = await written();
    await tamper([`update ${REVISION} set created_at = 'infinity' where ${OF} 1`, [unreadable]]);
    lines.length = 0;

    const summary = await verify();

    expect(summary.errors).toBe(1);
    expect(await checkOf(unreadable)).toBeUndefined();
    expect(await checkOf(readable)).toMatchObject({ fault: null });
    expect(lines.map((line) => line.fields['code'])).toContain('CHAT_CHAIN_UNREADABLE');
    await tamper([`update ${REVISION} set created_at = now() where ${OF} 1`, [unreadable]]);
  });

  it('reports every chain when the key they were sealed with is gone', async () => {
    const id = await written();
    const { rows } = await run('select * from chat_mac_key');
    await tamper(['delete from chat_mac_key where tenant_id = $1', [TENANT]]);

    await verify();

    expect(await checkOf(id)).toMatchObject({ fault: 'key', entries: '0' });
    const key = rows[0] ?? {};
    await run(
      `insert into chat_mac_key (tenant_id, id, wrapping_key_id, wrapped_key, created_at)
       values ($1, $2, $3, $4, $5)`,
      [key['tenant_id'], key['id'], key['wrapping_key_id'], key['wrapped_key'], key['created_at']],
    );
  });
});

describe('the nightly job', () => {
  const resources = () => ({
    database,
    storage: null,
    orphanSweep: 'off' as const,
    logger,
    audit: { database: auditor, anchors: null },
    keys: keyPort,
  });

  it('fails the run when a chain is broken, so that it shows as failed', async () => {
    const created = chatChainJob.create(resources());
    if (!('run' in created)) throw new Error(created.unavailable);

    await expect(
      created.run({
        signal: new AbortController().signal,
        state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
      }),
    ).rejects.toThrow(ChatChainFailedError);
  });

  it('says why it cannot run without the read-only login or a key provider', () => {
    const { audit: _login, ...without } = resources();
    expect(chatChainJob.create(without)).toMatchObject({
      unavailable: expect.stringContaining('audit login') as unknown,
    });
    expect(chatChainJob.create({ ...resources(), keys: null })).toMatchObject({
      unavailable: expect.stringContaining('key provider') as unknown,
    });
  });

  it('stops between chains when it is asked to', async () => {
    const stop = new AbortController();
    let readings = 0;
    // The clock is read at the start and once for each chain recorded.
    const now = () => {
      readings += 1;
      if (readings > 1) stop.abort();
      return new Date();
    };

    const summary = await verify(stop.signal, now);

    expect(summary).toMatchObject({ checked: 1 });
    expect(lines.map((line) => line.fields['code'])).toContain('CHAT_CHAIN_VERIFICATION_STOPPED');
  });

  it('reads with a login that can change nothing', async () => {
    const attempts = [
      sql`update chat_message set body_mac = 'x'`,
      sql`delete from chat_message_revision`,
      sql`update chat_chain_check set fault = null`,
      sql`select wrapped_key from chat_mac_key`,
    ];

    for (const attempt of attempts) {
      await expect(auditor.withTenant(TENANT, (tx) => tx.execute(attempt))).rejects.toMatchObject({
        cause: { message: expect.stringMatching(/permission denied/) as unknown },
      });
    }
  });
});
