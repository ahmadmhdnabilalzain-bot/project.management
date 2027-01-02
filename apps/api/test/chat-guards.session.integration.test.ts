/** The guards of direct messages, each with a request that only it refuses. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChatConversations } from '../src/modules/chat/chat.conversations.js';
import {
  call,
  client,
  consultant,
  contractor,
  conversationOf,
  database,
  idOf,
  open,
  people,
  post,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
} from './support/chat-session.js';

beforeAll(() => startChatSession());
afterAll(stopChatSession);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const answer = (response: { statusCode: number; json(): unknown }) => [
  response.statusCode,
  (response.json() as { code?: string }).code,
];
const LIMITED = [429, 'RATE_LIMITED'];

/** A writer of their own, so that no other test's messages count against them. */
const writer = (name: string) => signedIn(name, 'lead_consultant');

/** Puts a send limit's counter where the test wants it; the clock stands still meanwhile. */
const counted = (bucket: string, hits: number) =>
  run(`update chat_rate_window set hits = $2 where bucket = $1`, [bucket, hits]);
const freezeClock = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });

describe('the send limits', () => {
  it.each([
    ['hour', 5],
    ['day', 20],
  ])('stop new direct messages at the limit of the %s', async (window, limit) => {
    const busy = await writer(`Busy ${window}`);
    freezeClock();
    expect((await open(busy, client)).statusCode).toBe(201);
    await counted(`dm:${busy.person.userId}:${window}`, limit);

    expect(answer(await open(busy, contractor))).toEqual(LIMITED);
    // The conversation there already is costs nothing.
    expect((await open(busy, client)).statusCode).toBe(200);
  });

  it.each([
    ['conversation', (id: string) => `conversation:${id}`, 120],
    ['project', () => 'project', 600],
  ])('stop messages at the limit of the %s', async (_name, bucket, limit) => {
    const busy = await writer(`Loud ${_name}`);
    const id = await conversationOf(busy, client);
    freezeClock();
    expect((await post(busy, id, 'one')).statusCode).toBe(201);
    await counted(bucket(id), limit);

    expect(answer(await post(busy, id, 'two'))).toEqual(LIMITED);
    await counted(bucket(id), 0);
  });
});

describe('two at once', () => {
  it('are numbered one after the other', async () => {
    const first = await writer('First');
    const second = await writer('Second');
    const id = await conversationOf(first, second);

    const sent = await Promise.all(
      Array.from({ length: 8 }, () => [post(first, id, 'a'), post(second, id, 'b')]).flat(),
    );

    expect(sent.map((one) => one.statusCode)).toEqual(Array<number>(16).fill(201));
    const seqs = sent.map((one) => one.json<{ seq: number }>().seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 16 }, (_, n) => n + 1));
  });

  it('opening the same conversation both get it', async () => {
    const asker = await writer('Asker');
    // What the loser of the race meets when the other's row goes in first.
    vi.spyOn(ChatConversations.prototype, 'openDirectMessage').mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), {
        code: '23505',
        constraint: 'chat_conversation_dm_uq',
      }),
    );

    expect((await open(asker, client)).statusCode).toBe(201);
  });
});

describe('who can be written to', () => {
  it('leaves out a person whose role cannot write messages', async () => {
    const silent = await signedIn('Lawyer', 'developer');
    await run(
      `update project_member_roles set role_key = 'legal_officer' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [silent.person.userId],
    );

    const listed = await call(consultant, 'GET', '/recipients');

    expect(listed.body).not.toContain('Lawyer');
    expect(answer(await open(consultant, silent))).toEqual([422, 'REFERENCE_INVALID']);
  });

  it('reads as read only, and takes nothing, once their company is suspended', async () => {
    const paused = await signedIn('Paused company', 'main_contractor');
    const id = await conversationOf(consultant, paused);
    await run(`update participants set status = 'suspended' where id = $1`, [
      paused.person.participantId,
    ]);

    const list = (await call(consultant, 'GET', '/conversations')).json<{
      items: { id: string; readOnly: boolean }[];
    }>();

    expect(list.items.find((one) => one.id === id)?.readOnly).toBe(true);
    expect(answer(await open(consultant, paused))).toEqual([422, 'REFERENCE_INVALID']);
    expect(answer(await post(consultant, id, 'still there?'))).toEqual([
      422,
      'CONVERSATION_READ_ONLY',
    ]);
  });
});

describe('the other person of a direct message', () => {
  interface Listed {
    items: { id: string; readOnly: boolean; counterpart: { organisationName: string } }[];
  }
  const listed = async (id: string) =>
    (await call(consultant, 'GET', '/conversations'))
      .json<Listed>()
      .items.find((one) => one.id === id);

  it('is found by the company they were written to for, not by another they also act for', async () => {
    const twice = await signedIn('Two companies', 'main_contractor');
    const id = await conversationOf(consultant, twice);
    const first = (await listed(id))?.counterpart.organisationName;
    await run(
      `update project_members set deleted_at = now() where user_id = $1 and participant_id = $2`,
      [twice.person.userId, twice.person.participantId],
    );
    await people.secondCompany(twice.person, PROJECT);

    // Their seat for the second company is live; it is not the one in this conversation.
    expect(await listed(id)).toMatchObject({
      readOnly: true,
      counterpart: { organisationName: first },
    });
  });

  it('reads as read only, and takes nothing, once their role no longer writes messages', async () => {
    const moved = await signedIn('Moved to legal', 'developer');
    const id = await conversationOf(consultant, moved);
    expect((await listed(id))?.readOnly).toBe(false);
    await run(
      `update project_member_roles set role_key = 'legal_officer' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [moved.person.userId],
    );

    expect((await listed(id))?.readOnly).toBe(true);
    expect(answer(await post(consultant, id, 'still there?'))).toEqual([
      422,
      'CONVERSATION_READ_ONLY',
    ]);
  });
});

describe('the list of conversations', () => {
  interface Page {
    readonly items: { id: string }[];
    readonly nextCursor: string | null;
  }
  const page = async (who: Signed, query: string) =>
    (await call(who, 'GET', `/conversations${query}`)).json<Page>();

  it('comes in pages, the newest first, each conversation once', async () => {
    const reader = await writer('Reader');
    const made: string[] = [];
    for (const other of [client, contractor, consultant]) {
      const id = await conversationOf(reader, other);
      await post(reader, id, 'hello');
      made.unshift(id);
    }

    const first = await page(reader, '?limit=2');
    const second = await page(reader, `?limit=2&cursor=${first.nextCursor}`);

    expect([...first.items, ...second.items].map((one) => one.id)).toEqual(made);
    expect(second.nextCursor).toBeNull();
    // A cursor is its reader's own.
    const stolen = await call(client, 'GET', `/conversations?cursor=${first.nextCursor}`);
    expect(stolen.statusCode).toBe(400);
  });
});

describe('what is kept', () => {
  it('records that a conversation was opened', async () => {
    const opener = await writer('Opener');
    const id = await conversationOf(opener, client);

    const { rows } = await run(
      `select 1 from audit_event where action = 'chat.conversation_created' and record_id = $1`,
      [id],
    );

    expect(rows).toHaveLength(1);
  });

  it("never puts a device's clock ahead of the server's", async () => {
    const ahead = await writer('Ahead');
    const id = await conversationOf(ahead, client);

    const sent = await call(
      ahead,
      'POST',
      `/conversations/${id}/messages`,
      { body: 'x', clientMsgId: randomUUID(), clientCreatedAt: '2999-01-01T00:00:00.000Z' },
      { 'idempotency-key': `"${randomUUID()}"` },
    );

    const message = sent.json<{ createdAt: string; clientCreatedAt: string }>();
    expect(message.clientCreatedAt).toBe(message.createdAt);
  });
});

describe('the database, whatever the application does', () => {
  const sqlState = async (work: Promise<unknown>) => {
    try {
      await work;
      return 'done';
    } catch (error) {
      let cause = error as { code?: string; cause?: unknown };
      while (cause.code === undefined && cause.cause !== undefined) {
        cause = cause.cause as typeof cause;
      }
      return cause.code;
    }
  };

  it('takes no message in the name of another company', async () => {
    const sender = await writer('Forger');
    const id = await conversationOf(sender, client);
    const first = idOf(await post(sender, id, 'mine'));
    const { userId, participantId } = sender.person;

    const forged = database.withScope(
      { tenantId: TENANT, projectId: PROJECT, userId, participantId },
      (tx) =>
        tx.execute(sql`insert into chat_message
          (id, tenant_id, project_id, conversation_id, seq, chain_no, chain_mac, body_mac,
           sender_user_id, sender_participant_id, client_msg_id, created_at, change_no,
           state_mac, mac_key_id)
          select ${randomUUID()}, tenant_id, project_id, conversation_id, 2, 2, chain_mac,
                 body_mac, sender_user_id, ${client.person.participantId}, ${randomUUID()},
                 now(), 2, state_mac, mac_key_id
            from chat_message where id = ${first}`),
    );

    expect(await sqlState(forged)).toBe('42501');
  });

  it('lets a message change only in the columns an edit or a removal writes', async () => {
    const { rows } = await run<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_app' and table_name = 'chat_message' and privilege_type = 'UPDATE'
        order by column_name`,
    );

    expect(rows.map((row) => row.column_name)).toEqual([
      'change_no',
      'current_rev',
      'deleted_at',
      'deleted_by',
      'edited_at',
      'row_version',
      'state_mac',
    ]);
  });
});
