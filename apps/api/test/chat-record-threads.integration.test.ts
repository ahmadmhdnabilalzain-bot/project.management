/**
 * What the database holds about threads on records, whatever the application does (ADR-0020 D3a):
 * a company's internal thread is that company's alone, nobody writes in another's name, what is
 * written stays, and read state is its person's own and only for a thread they can see.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  PROJECT,
  run,
  startChatWorld,
  stopChatWorld,
  TENANT,
  who,
} from './support/chat-world.js';

const RECORD = randomUUID();
const KEY = randomUUID();

beforeAll(async () => {
  await startChatWorld();
  await run(
    `insert into chat_mac_key (tenant_id, id, wrapping_key_id, wrapped_key)
     values ($1, $2, 'test', '\\x00')`,
    [TENANT, KEY],
  );
});
afterAll(stopChatWorld);

type ThreadClass = 'wsh' | 'prv';
const table = (name: string, threadClass: ThreadClass) => sql.identifier(`${name}_${threadClass}`);

/** The organisation each transaction of the named person is bound to. */
const asPerson: typeof as = (name, work, override) =>
  as(name, work, { partyOrgId: who(name).organisationId, ...override });

const ownerColumn = (threadClass: ThreadClass) =>
  threadClass === 'prv' ? sql`, owner_org_id` : sql``;
const ownerValue = (threadClass: ThreadClass, organisationId: string) =>
  threadClass === 'prv' ? sql`, ${organisationId}` : sql``;

async function thread(
  threadClass: ThreadClass,
  by: string,
  recordId: string = randomUUID(),
  organisationId = who(by).organisationId,
): Promise<string> {
  const id = randomUUID();
  await asPerson(by, (tx) =>
    tx.execute(sql`
      insert into ${table('chat_thread', threadClass)}
        (tenant_id, project_id, id, record_type, record_id, created_by${ownerColumn(threadClass)})
      values (${TENANT}, ${PROJECT}, ${id}, 'blocker', ${recordId}, ${who(by).userId}
        ${ownerValue(threadClass, organisationId)})`),
  );
  return id;
}

let seq = 0;
async function message(threadClass: ThreadClass, by: string, threadId: string, sender = by) {
  const id = randomUUID();
  seq += 1;
  await asPerson(by, (tx) =>
    tx.execute(sql`
      insert into ${table('chat_thread_message', threadClass)}
        (tenant_id, project_id, thread_id, id, seq, change_no, chain_no, chain_mac, body_mac,
         sender_user_id, sender_participant_id, client_msg_id, created_at, mac_key_id
         ${ownerColumn(threadClass)})
      values (${TENANT}, ${PROJECT}, ${threadId}, ${id}, ${seq}, ${seq}, ${seq}, 'c', 'b',
        ${who(sender).userId}, ${who(sender).participantId}, ${randomUUID()}, now(), ${KEY}
        ${ownerValue(threadClass, who(by).organisationId)})`),
  );
  return id;
}

const seen = async (threadClass: ThreadClass, by: string, threadId: string) =>
  asPerson(by, async (tx) => {
    const { rows } = await tx.execute(
      sql`select id from ${table('chat_thread', threadClass)} where id = ${threadId}`,
    );
    return rows.length;
  });

const markRead = (threadClass: ThreadClass, by: string, threadId: string, reader = by) =>
  asPerson(by, (tx) =>
    tx.execute(sql`
      insert into ${table('chat_thread_read', threadClass)}
        (tenant_id, project_id, thread_id, user_id, last_read_seq${ownerColumn(threadClass)})
      values (${TENANT}, ${PROJECT}, ${threadId}, ${who(reader).userId}, 1
        ${ownerValue(threadClass, who(by).organisationId)})`),
  );

/** The database's code for a refusal, wherever the driver put it. */
const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'accepted';
  } catch (error) {
    const { code, cause } = error as { code?: string; cause?: { code?: string } };
    return cause?.code ?? code ?? 'unknown';
  }
};
const ROW_SECURITY = '42501';

describe('a shared thread', () => {
  it('is read by another company of the project, and by nobody on another project', async () => {
    const id = await thread('wsh', 'main_contractor', RECORD);

    expect(await seen('wsh', 'lead_consultant', id)).toBe(1);
    await expect(
      asPerson(
        'lead_consultant',
        async (tx) => (await tx.execute(sql`select id from chat_thread_wsh where id = ${id}`)).rows,
        { projectId: randomUUID() },
      ),
    ).resolves.toEqual([]);
  });

  it('takes a message in the name of its writer only', async () => {
    const id = await thread('wsh', 'main_contractor');

    await expect(message('wsh', 'lead_consultant', id)).resolves.toBeDefined();
    expect(await refusal(message('wsh', 'lead_consultant', id, 'main_contractor'))).toBe(
      ROW_SECURITY,
    );
  });

  it('is one for a record', async () => {
    const recordId = randomUUID();
    await thread('wsh', 'main_contractor', recordId);

    expect(await refusal(thread('wsh', 'lead_consultant', recordId))).toBe('23505');
  });
});

describe("a company's internal thread", () => {
  it('is read by its company and by no other, not even the consultant or the client', async () => {
    const id = await thread('prv', 'main_contractor');
    await message('prv', 'main_contractor', id);

    expect(await seen('prv', 'main_contractor', id)).toBe(1);
    const reads = await Promise.all(
      ['lead_consultant', 'developer', 'contractor_two'].map(async (other) => {
        const messages = await asPerson(other, async (tx) =>
          tx.execute(sql`select id from chat_thread_message_prv where thread_id = ${id}`),
        );
        return [other, await seen('prv', other, id), messages.rows.length];
      }),
    );
    expect(reads).toEqual([
      ['lead_consultant', 0, 0],
      ['developer', 0, 0],
      ['contractor_two', 0, 0],
    ]);
  });

  it('is not read by a transaction that names no company', async () => {
    const id = await thread('prv', 'main_contractor');

    const rows = await as('main_contractor', async (tx) =>
      tx.execute(sql`select id from chat_thread_prv where id = ${id}`),
    );

    expect(rows.rows).toEqual([]);
  });

  it('is not opened or written in for another company', async () => {
    const theirs = who('main_contractor').organisationId;
    expect(await refusal(thread('prv', 'lead_consultant', randomUUID(), theirs))).toBe(
      ROW_SECURITY,
    );

    const id = await thread('prv', 'main_contractor');
    // Their own company as owner: the message's thread then does not exist for that company.
    expect(await refusal(message('prv', 'lead_consultant', id))).not.toBe('accepted');
  });

  it('is one for each company on a record', async () => {
    const recordId = randomUUID();
    await thread('prv', 'main_contractor', recordId);

    await expect(thread('prv', 'lead_consultant', recordId)).resolves.toBeDefined();
    expect(await refusal(thread('prv', 'main_contractor', recordId))).toBe('23505');
  });
});

describe.each(['wsh', 'prv'] as const)('what is written in a thread (%s)', (threadClass) => {
  it('can be neither changed nor removed', async () => {
    const id = await thread(threadClass, 'main_contractor');
    await message(threadClass, 'main_contractor', id);

    const statements = [
      sql`update ${table('chat_thread_message', threadClass)} set body_mac = 'x' where thread_id = ${id}`,
      sql`delete from ${table('chat_thread_message', threadClass)} where thread_id = ${id}`,
      sql`update ${table('chat_thread_message_revision', threadClass)} set body = 'x' where thread_id = ${id}`,
      sql`delete from ${table('chat_thread_message_revision', threadClass)} where thread_id = ${id}`,
      sql`delete from ${table('chat_thread', threadClass)} where id = ${id}`,
    ];
    const answers = await Promise.all(
      statements.map((statement) =>
        refusal(asPerson('main_contractor', (tx) => tx.execute(statement))),
      ),
    );
    expect(answers).toEqual(statements.map(() => ROW_SECURITY));
  });
});

/** A text for a message, as the named person's own transaction would add it. */
const text = (
  threadClass: ThreadClass,
  by: string,
  threadId: string,
  messageId: string,
  revNo: number,
) =>
  asPerson(by, (tx) =>
    tx.execute(sql`
      insert into ${table('chat_thread_message_revision', threadClass)}
        (tenant_id, project_id, thread_id, message_id, rev_no, body, chain_no, chain_mac, body_mac,
         created_at${ownerColumn(threadClass)})
      values (${TENANT}, ${PROJECT}, ${threadId}, ${messageId}, ${revNo}, 'forged', ${++seq}, 'c',
        'b', now() ${ownerValue(threadClass, who(by).organisationId)})`),
  );

describe('nobody writes in another’s name', () => {
  it('adds no text to another person’s message in a shared thread', async () => {
    const id = await thread('wsh', 'main_contractor');
    const theirs = await message('wsh', 'main_contractor', id);

    expect(await refusal(text('wsh', 'lead_consultant', id, theirs, 0))).toBe(ROW_SECURITY);
  });

  it.each(['wsh', 'prv'] as const)('writes its own text once, and no later one (%s)', async (c) => {
    const id = await thread(c, 'main_contractor');
    const mine = await message(c, 'main_contractor', id);

    expect(await refusal(text(c, 'main_contractor', id, mine, 0))).toBe('accepted');
    expect(await refusal(text(c, 'main_contractor', id, mine, 1))).toBe(ROW_SECURITY);
  });

  it.each(['wsh', 'prv'] as const)('opens no thread as somebody else (%s)', async (c) => {
    const opening = asPerson('main_contractor', (tx) =>
      tx.execute(sql`
        insert into ${table('chat_thread', c)}
          (tenant_id, project_id, id, record_type, record_id, created_by${ownerColumn(c)})
        values (${TENANT}, ${PROJECT}, ${randomUUID()}, 'blocker', ${randomUUID()},
          ${who('lead_consultant').userId}
          ${ownerValue(c, who('main_contractor').organisationId)})`),
    );

    expect(await refusal(opening)).toBe(ROW_SECURITY);
  });
});

describe('read state', () => {
  it('is its own person’s: nobody writes or reads another’s', async () => {
    const id = await thread('wsh', 'main_contractor');

    await markRead('wsh', 'main_contractor', id);

    expect(await refusal(markRead('wsh', 'lead_consultant', id, 'developer'))).toBe(ROW_SECURITY);
    const rows = await asPerson('lead_consultant', async (tx) =>
      tx.execute(sql`select user_id from chat_thread_read_wsh where thread_id = ${id}`),
    );
    expect(rows.rows).toEqual([]);
  });

  it('is not written for a thread its person cannot see', async () => {
    const id = await thread('prv', 'main_contractor');

    expect(await refusal(markRead('prv', 'lead_consultant', id))).toBe(ROW_SECURITY);
  });
});
