import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyChain } from '../src/modules/chat/chat.seals.js';
import { KEY_PORT } from '../src/platform/crypto/crypto.tokens.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';
import { keyPort } from './support/signature-commit.js';

/** Chat through its routes, as people who really sign in: each party, and those refused. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const CHAT = `/api/v1/projects/${PROJECT}/chat`;

const run = <Row extends object = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  fixture.adminPool.query<Row>(text, values);

interface Signed {
  readonly person: Person;
  readonly browser: Browser;
}

/** A role that fits each kind of company, so that the person is a real user of the product. */
const ROLE_OF: Readonly<Record<string, string>> = {
  developer: 'developer_representative',
  lead_consultant: 'lead_consultant_design_manager',
  main_contractor: 'project_manager',
  supervision_consultant: 'consultant_document_controller',
};

async function signedIn(name: string, partyType: string, project = PROJECT): Promise<Signed> {
  const person = await people.seat(project);
  await run(`update users set display_name = $2 where id = $1`, [person.userId, name]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    // A consultant's role is held to disciplines, as on a real project.
    `update project_member_roles set role_key = $2,
            abac_conditions = '{"disciplines": ["STR"]}'
      where project_member_id in (select id from project_members where user_id = $1)`,
    [person.userId, ROLE_OF[partyType]],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

let consultant: Signed;
let client: Signed;
let contractor: Signed;
let outsider: Signed;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const id of [PROJECT, OTHER_PROJECT]) {
    await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [id, TENANT]);
  }
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4), [], (builder) => {
    builder.overrideProvider(KEY_PORT).useValue(keyPort);
  });
  consultant = await signedIn('Consultant', 'lead_consultant');
  client = await signedIn('Client', 'developer');
  contractor = await signedIn('Contractor', 'main_contractor');
  outsider = await signedIn('Outsider', 'lead_consultant', OTHER_PROJECT);
});

afterAll(async () => {
  vi.useRealTimers();
  await closeAuthApps();
  await fixture.stop();
});

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const call = (
  who: Signed,
  method: Method,
  path: string,
  payload?: object,
  headers: Record<string, string> = {},
) =>
  who.browser.request(
    method,
    `${CHAT}${path}`,
    { 'x-pm-csrf': '1', origin: ORIGIN, ...headers },
    undefined,
    payload,
  );

const open = (who: Signed, other: Signed) =>
  call(who, 'POST', '/dms', { targetUserId: other.person.userId });

const post = (who: Signed, conversation: string, body: string, key: string = randomUUID()) =>
  call(
    who,
    'POST',
    `/conversations/${conversation}/messages`,
    { body, clientMsgId: randomUUID() },
    { 'idempotency-key': `"${key}"` },
  );

const read = (who: Signed, conversation: string, query = '') =>
  call(who, 'GET', `/conversations/${conversation}/messages${query}`);

const edit = (who: Signed, message: string, version: number, body: string) =>
  call(who, 'PATCH', `/messages/${message}`, { body }, { 'if-match': `"${version}"` });

const remove = (who: Signed, message: string, version: number) =>
  call(who, 'DELETE', `/messages/${message}`, undefined, { 'if-match': `"${version}"` });

const names = async (who: Signed) =>
  (await call(who, 'GET', '/recipients'))
    .json<{ items: { name: string }[] }>()
    .items.map((person) => person.name);

const idOf = (response: { json(): unknown }) => (response.json() as { id: string }).id;

async function conversationOf(a: Signed, b: Signed): Promise<string> {
  const response = await open(a, b);
  expect([200, 201], response.body).toContain(response.statusCode);
  return idOf(response);
}

describe('who can be written to (L-055 j)', () => {
  it('never lists the client side to a contractor', async () => {
    expect(await names(contractor)).toEqual(['Consultant']);
    expect(await names(consultant)).toEqual(['Client', 'Contractor']);
    expect(await names(client)).toEqual(['Consultant', 'Contractor']);
  });

  it('refuses a contractor who starts with the client, and says why', async () => {
    const response = await open(contractor, client);

    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({ code: 'CHAT_PARTY_NOT_REACHABLE' });
  });

  it('answers alike for a person outside the project and for nobody', async () => {
    const answers = [
      await open(consultant, outsider),
      await call(consultant, 'POST', '/dms', { targetUserId: randomUUID() }),
      await open(consultant, consultant),
    ];

    for (const response of answers) {
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    }
  });

  it('hides the project from a person with no seat on it, on every route', async () => {
    const answers = [
      await call(outsider, 'GET', '/conversations'),
      await call(outsider, 'GET', '/recipients'),
      await open(outsider, consultant),
      await post(outsider, randomUUID(), 'hello'),
    ];

    expect(answers.map((response) => response.statusCode)).toEqual([404, 404, 404, 404]);
  });

  it('opens one conversation for a pair, whoever asks second', async () => {
    const first = await open(client, contractor);
    const second = await open(contractor, client);

    expect(first.statusCode, first.body).toBe(201);
    expect(second.statusCode, second.body).toBe(200);
    expect(idOf(second)).toBe(idOf(first));
    expect(second.json()).toMatchObject({ counterpart: { name: 'Client' }, readOnly: false });
  });
});

describe('a role held to no particular discipline or place', () => {
  it('chats like any other', async () => {
    const everywhere = await signedIn('Everywhere', 'supervision_consultant');
    await run(
      `update project_member_roles set role_key = 'resident_engineer',
              abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [everywhere.person.userId],
    );
    await everywhere.browser.signIn(everywhere.person.subject);

    expect((await open(everywhere, client)).statusCode).toBe(201);
  });
});

describe('messages', () => {
  it('numbers them without gaps and counts what the other has not read', async () => {
    const id = await conversationOf(consultant, client);
    const one = await post(consultant, id, 'first');
    const two = await post(consultant, id, 'second');

    expect(one.statusCode, one.body).toBe(201);
    expect(one.headers.etag).toBe('"1"');
    expect([one.json<{ seq: number }>().seq, two.json<{ seq: number }>().seq]).toEqual([1, 2]);
    const [mine] = (await call(client, 'GET', '/conversations'))
      .json<{ items: { id: string; unread: number }[] }>()
      .items.filter((conversation) => conversation.id === id);
    expect(mine?.unread).toBe(2);
    const marked = await call(client, 'PUT', `/conversations/${id}/read`, { lastReadSeq: 99 });
    expect(marked.json(), marked.body).toMatchObject({ unread: 0, lastReadSeq: 2 });
    const back = await call(client, 'PUT', `/conversations/${id}/read`, { lastReadSeq: 1 });
    expect(back.json()).toMatchObject({ lastReadSeq: 2 });
  });

  it('is written once for each key', async () => {
    const id = await conversationOf(consultant, client);
    const key = randomUUID();
    const body = { body: 'once', clientMsgId: randomUUID() };
    const send = (payload: object) =>
      call(consultant, 'POST', `/conversations/${id}/messages`, payload, {
        'idempotency-key': `"${key}"`,
      });

    const first = await send(body);
    const again = await send(body);
    const different = await send({ ...body, body: 'twice' });
    const unkeyed = await call(consultant, 'POST', `/conversations/${id}/messages`, body);

    expect(again.json()).toEqual(first.json());
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(different.statusCode, different.body).toBe(422);
    expect(unkeyed.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });

  it('are hidden from everyone who is not in the conversation', async () => {
    const id = await conversationOf(consultant, client);
    const message = idOf(await post(consultant, id, 'not for the contractor'));

    const answers = [
      await read(contractor, id),
      await post(contractor, id, 'let me in'),
      await call(contractor, 'PUT', `/conversations/${id}/read`, { lastReadSeq: 1 }),
      await edit(contractor, message, 1, 'changed'),
      await remove(contractor, message, 1),
    ];

    expect(answers.map((response) => response.statusCode)).toEqual([404, 404, 404, 404, 404]);
    const listed = await call(contractor, 'GET', '/conversations');
    expect(listed.body).not.toContain(id);
  });

  it.each([
    ['nothing', ''],
    ['only spaces', '   '],
    ['a direction override', 'pay \u202E000,1'],
    ['too much', 'x'.repeat(4001)],
  ])('refuses %s', async (_name, body) => {
    const id = await conversationOf(consultant, client);

    const response = await post(consultant, id, body);

    expect(response.json(), response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('can be changed and removed by their sender, and the chain still verifies', async () => {
    const id = await conversationOf(consultant, contractor);
    const message = idOf(await post(consultant, id, 'draft'));
    const kept = idOf(await post(contractor, id, 'kept'));
    const before = (await read(consultant, id)).json<{ items: { changeNo: number }[] }>();

    const notMine = await edit(contractor, message, 1, 'mine now');
    const stale = await edit(consultant, message, 7, 'stale');
    const edited = await edit(consultant, message, 1, 'final');
    const removed = await remove(consultant, message, 2);
    const after = await edit(consultant, message, 3, 'back');

    expect(notMine.statusCode, notMine.body).toBe(403);
    expect(stale.json()).toMatchObject({ code: 'STALE_VERSION' });
    expect(edited.json(), edited.body).toMatchObject({ body: 'final', rowVersion: 2 });
    expect(removed.json(), removed.body).toMatchObject({ body: null, rowVersion: 3 });
    expect(after.statusCode, after.body).toBe(409);

    const since = Math.max(...before.items.map((item) => item.changeNo));
    const changed = await read(contractor, id, `?changedAfter=${since}`);
    expect(changed.json(), changed.body).toMatchObject({
      items: [{ id: message, body: null }],
      more: false,
    });
    expect((await read(contractor, id)).body).toContain(kept);
    await expectSoundChain(id, ['draft', 'kept', 'final', null]);
    const audited = await run<{ action: string }>(
      `select action from audit_event where record_id = $1 order by seq`,
      [message],
    );
    expect(audited.rows.map((row) => row.action)).toEqual([
      'chat.message_edited',
      'chat.message_deleted',
    ]);
  });

  it('are paged from the newest back', async () => {
    const id = await conversationOf(client, contractor);
    for (const text of ['a', 'b', 'c']) await post(client, id, text);

    const latest = await read(contractor, id, '?limit=2');
    const older = await read(contractor, id, '?limit=2&before=2');

    const texts = (r: { json(): unknown }) =>
      (r.json() as { items: { body: string }[] }).items.map((item) => item.body);
    expect(texts(latest)).toEqual(['b', 'c']);
    expect(latest.json()).toMatchObject({ more: true });
    expect(texts(older)).toEqual(['a']);
    expect(older.json()).toMatchObject({ more: false });
  });

  it('cannot be changed after the edit window', async () => {
    const id = await conversationOf(consultant, client);
    const message = idOf(await post(consultant, id, 'said'));
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * 60_000 });

    const late = await edit(consultant, message, 1, 'unsaid');
    vi.useRealTimers();

    expect(late.statusCode, late.body).toBe(409);
    expect(late.json()).toMatchObject({ code: 'CHAT_EDIT_WINDOW_CLOSED' });
  });

  it('stop at the send limit, with the time to wait', async () => {
    const busy = await signedIn('Busy', 'lead_consultant');
    const id = await conversationOf(busy, client);
    // The start of a window, so that the eleven fall into one.
    vi.useFakeTimers({ toFake: ['Date'], now: Math.ceil(Date.now() / 20_000) * 20_000 });
    const sent = [];
    for (let i = 0; i < 11; i += 1) sent.push(await post(busy, id, `n${i}`));
    vi.useRealTimers();

    expect(sent.slice(0, 10).map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    expect(sent[10]?.statusCode).toBe(429);
    expect(sent[10]?.headers['retry-after']).toBe('20');
    expect((await read(busy, id)).json<{ items: unknown[] }>().items).toHaveLength(10);
  });

  it('limits edits as it limits sending, since each one is kept', async () => {
    const editor = await signedIn('Editor', 'lead_consultant');
    const id = await conversationOf(editor, client);
    vi.useFakeTimers({ toFake: ['Date'], now: Math.ceil(Date.now() / 20_000) * 20_000 });
    const message = idOf(await post(editor, id, 'v0'));
    const edits = [];
    for (let v = 1; v <= 10; v += 1) edits.push(await edit(editor, message, v, `v${v}`));
    const removal = await remove(editor, message, 10);
    vi.useRealTimers();

    expect(edits.map((r) => r.statusCode)).toEqual([...Array<number>(9).fill(200), 429]);
    expect(edits[9]?.headers['retry-after']).toBe('20');
    // Taking a message back is never held up.
    expect(removal.statusCode, removal.body).toBe(200);
  });

  it('keeps no text outside the conversation, and replays nothing that was removed', async () => {
    const id = await conversationOf(consultant, client);
    const key = randomUUID();
    const body = { body: 'pin 4417 on the gate', clientMsgId: randomUUID() };
    const send = () =>
      call(consultant, 'POST', `/conversations/${id}/messages`, body, {
        'idempotency-key': `"${key}"`,
      });
    const message = idOf(await send());

    const kept = await run(
      `select 1 from idempotency_key k where row_to_json(k)::text like '%pin 4417%'`,
    );
    await remove(consultant, message, 1);
    const replay = await send();

    expect(kept.rowCount).toBe(0);
    expect(replay.statusCode, replay.body).toBe(201);
    expect(replay.json()).toMatchObject({ id: message, body: null, rowVersion: 2 });
    expect(replay.headers['idempotent-replayed']).toBe('true');
  });

  it('take no write from a suspended company, which still reads', async () => {
    const paused = await signedIn('Paused', 'main_contractor');
    const id = await conversationOf(consultant, paused);
    const theirs = idOf(await post(paused, id, 'before'));
    await run(`update participants set status = 'suspended' where id = $1`, [
      paused.person.participantId,
    ]);

    const refused = [
      await open(paused, contractor),
      await post(paused, id, 'after'),
      await edit(paused, theirs, 1, 'after'),
      await remove(paused, theirs, 1),
      await call(paused, 'PUT', `/conversations/${id}/read`, { lastReadSeq: 1 }),
    ];

    expect(refused.map((r) => r.statusCode)).toEqual([403, 403, 403, 403, 403]);
    expect((await read(paused, id)).statusCode).toBe(200);
  });

  it('close for writing when the other person leaves, and stay readable', async () => {
    const leaver = await signedIn('Leaver', 'main_contractor');
    const id = await conversationOf(consultant, leaver);
    const message = idOf(await post(consultant, id, 'before'));
    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      leaver.person.userId,
    ]);

    const written = await post(consultant, id, 'after');
    const changed = await edit(consultant, message, 1, 'rewritten');
    const reopened = await open(consultant, leaver);

    expect(written.json(), written.body).toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    expect(changed.json(), changed.body).toMatchObject({ code: 'CONVERSATION_READ_ONLY' });
    expect(reopened.json(), reopened.body).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect((await read(consultant, id)).body).toContain('before');
    expect(await names(consultant)).not.toContain('Leaver');
  });
});

describe('a person who moves to another company', () => {
  it('starts a new conversation, and the old one stays with the old seat', async () => {
    // Their own writer: the shared consultant has used up its limit on new conversations.
    const writer = await signedIn('Writer', 'lead_consultant');
    const mover = await signedIn('Mover', 'main_contractor');
    const old = await conversationOf(writer, mover);
    expect((await post(writer, old, 'for the old company')).statusCode).toBe(201);

    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      mover.person.userId,
    ]);
    await people.secondCompany(mover.person, PROJECT);
    const opened = await open(writer, mover);

    expect(opened.statusCode, opened.body).toBe(201);
    expect(idOf(opened)).not.toBe(old);
    expect((await read(mover, old)).statusCode).toBe(404);
    expect((await call(mover, 'GET', '/conversations')).body).not.toContain(old);
    expect((await read(mover, idOf(opened))).body).not.toContain('for the old company');
    expect((await read(writer, old)).body).toContain('for the old company');
    const again = await open(mover, writer);
    expect([again.statusCode, idOf(again)]).toEqual([200, idOf(opened)]);
  });
});

interface RevisionRow {
  chain_no: string;
  message_id: string;
  rev_no: number;
  sender_user_id: string;
  created_at: Date;
  body: string | null;
  body_mac: string;
  chain_mac: string;
}

/** Reads the conversation's whole chain as the database owner and verifies it with the key. */
async function expectSoundChain(conversation: string, bodies: (string | null)[]): Promise<void> {
  const { rows: keys } = await run<{ wrapping_key_id: string; wrapped_key: Buffer }>(
    `select wrapping_key_id, wrapped_key from chat_mac_key where tenant_id = $1`,
    [TENANT],
  );
  const [stored] = keys;
  if (stored === undefined) throw new Error('The tenant has no message key.');
  const key = await keyPort.unwrapDataKey(
    { wrappingKeyId: stored.wrapping_key_id, bytes: stored.wrapped_key },
    `chat-mac:${TENANT}`,
  );
  const { rows } = await run<RevisionRow>(
    `select r.*, m.sender_user_id from chat_message_revision r
       join chat_message m on m.id = r.message_id
      where r.conversation_id = $1 order by r.chain_no`,
    [conversation],
  );
  const { rows: heads } = await run<{ chain_head: string }>(
    `select chain_head from chat_conversation where id = $1`,
    [conversation],
  );
  const entries = rows.map((row) => ({
    chainNo: Number(row.chain_no),
    messageId: row.message_id,
    revNo: row.rev_no,
    senderUserId: row.sender_user_id,
    createdAt: row.created_at,
    body: row.body,
    bodyMac: row.body_mac,
    chainMac: row.chain_mac,
  }));

  expect(entries.map((entry) => entry.body)).toEqual(bodies);
  expect(verifyChain(key, entries, heads[0]?.chain_head ?? null)).toBeNull();
}
