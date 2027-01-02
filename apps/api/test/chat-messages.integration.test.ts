/**
 * Messages in the database (ADR-0020, slice M21-2a): whatever the application does, only a
 * conversation's members read them, only the sender changes one, and nothing is taken away.
 */
import { randomUUID } from 'node:crypto';
import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const CONVERSATION = randomUUID();
const MESSAGE = randomUUID();
const KEY = randomUUID();

let fixture: MigratedPostgres;
let database: Database;
let sender: Person;
let other: Person;
let stranger: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const scopeOf = ({ userId, participantId }: Person) => ({
  tenantId: TENANT,
  projectId: PROJECT,
  userId,
  participantId,
});

/** The rows the statement touched or found, or the constraint or SQLSTATE that refused it. */
async function attempt(who: Person, statement: SQL): Promise<number | string> {
  try {
    return await database.withScope(scopeOf(who), async (tx) => {
      const result = await tx.execute(statement);
      return result.rowCount ?? 0;
    });
  } catch (error) {
    let cause = error as { code?: string; constraint?: string; cause?: unknown } | undefined;
    while (cause !== undefined && cause.code === undefined) cause = cause.cause as typeof cause;
    if (cause === undefined) throw error;
    return cause.constraint ?? cause.code ?? 'unknown';
  }
}

const DENIED = '42501';

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(2);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  const people = seatsOn(run, TENANT);
  sender = await people.seat(PROJECT);
  other = await people.seat(PROJECT);
  stranger = await people.seat(PROJECT);
  const pair = [sender, other]
    .map((person) => `${person.userId}:${person.participantId}`)
    .sort()
    .join('|');
  await database.withScope(scopeOf(sender), async (tx) => {
    await tx.execute(sql`insert into chat_conversation
      (id, tenant_id, project_id, kind, dm_key, created_by, created_by_participant_id)
      values (${CONVERSATION}, ${TENANT}, ${PROJECT}, 'dm', ${pair}, ${sender.userId},
        ${sender.participantId})`);
    for (const member of [sender, other]) {
      await tx.execute(sql`insert into chat_member
        (tenant_id, project_id, conversation_id, user_id, participant_id, added_by)
        values (${TENANT}, ${PROJECT}, ${CONVERSATION}, ${member.userId},
          ${member.participantId}, ${sender.userId})`);
    }
  });
  await run(
    `insert into chat_mac_key (tenant_id, id, wrapping_key_id, wrapped_key) values ($1, $2, 'k', 'x')`,
    [TENANT, KEY],
  );
  expect(await attempt(sender, insertMessage(sender, MESSAGE, 1))).toBe(1);
  expect(await attempt(sender, insertRevision(MESSAGE, 0, 1))).toBe(1);
});

afterAll(async () => {
  await fixture.stop();
});

const insertMessage = (as: Person, id: string, seq: number): SQL => sql`
  insert into chat_message
    (id, tenant_id, project_id, conversation_id, seq, chain_no, chain_mac, body_mac,
     sender_user_id, sender_participant_id, client_msg_id, created_at, change_no, state_mac,
     mac_key_id)
  values (${id}, ${TENANT}, ${PROJECT}, ${CONVERSATION}, ${seq}, ${seq}, 'c', 'b',
    ${as.userId}, ${as.participantId}, ${randomUUID()}, now(), ${seq}, 's', ${KEY})`;

const insertRevision = (message: string, revNo: number, chainNo: number): SQL => sql`
  insert into chat_message_revision
    (tenant_id, project_id, conversation_id, message_id, rev_no, body, chain_no, chain_mac,
     body_mac, created_at)
  values (${TENANT}, ${PROJECT}, ${CONVERSATION}, ${message}, ${revNo}, 'text', ${chainNo}, 'c',
    'b', now())`;

const touch = sql`update chat_message set row_version = row_version where id = ${MESSAGE}`;

describe('reading', () => {
  it.each([
    ['chat_message', () => sender, 1],
    ['chat_message', () => other, 1],
    ['chat_message', () => stranger, 0],
    ['chat_message_revision', () => other, 1],
    ['chat_message_revision', () => stranger, 0],
  ])('shows %s to members only', async (table, who, rows) => {
    expect(await attempt(who(), sql`select 1 from ${sql.identifier(table)}`)).toBe(rows);
  });
});

describe('writing', () => {
  it('takes no message in another name or from outside the conversation', async () => {
    expect(await attempt(other, insertMessage(sender, randomUUID(), 5))).toBe(DENIED);
    expect(await attempt(stranger, insertMessage(stranger, randomUUID(), 5))).toBe(DENIED);
  });

  it('lets only the sender change a message or add a text to it', async () => {
    expect(await attempt(other, touch)).toBe('chat_message_not_yours');
    expect(await attempt(other, insertRevision(MESSAGE, 1, 9))).toBe('chat_message_not_yours');
    expect(await attempt(stranger, touch)).toBe(0);
    expect(await attempt(sender, touch)).toBe(1);
  });

  it.each([
    sql`update chat_message set seq = 9 where id = ${MESSAGE}`,
    sql`update chat_message set chain_mac = 'x' where id = ${MESSAGE}`,
    sql`update chat_message_revision set body = 'x' where message_id = ${MESSAGE}`,
    sql`delete from chat_message_revision where message_id = ${MESSAGE}`,
    sql`delete from chat_message where id = ${MESSAGE}`,
    sql`delete from chat_conversation where id = ${CONVERSATION}`,
    sql`update chat_conversation set dm_key = null where id = ${CONVERSATION}`,
  ])('grants nobody a change of what is sealed (%#)', async (statement) => {
    expect(await attempt(sender, statement)).toBe(DENIED);
  });

  it('never brings a removed message back', async () => {
    const remove = sql`update chat_message set deleted_at = now() where id = ${MESSAGE}`;
    expect(await attempt(sender, remove)).toBe(1);

    const back = sql`update chat_message set deleted_at = null where id = ${MESSAGE}`;
    expect(await attempt(sender, back)).toBe('chat_message_removed');
    expect(await attempt(sender, insertRevision(MESSAGE, 2, 20))).toBe('chat_message_not_yours');
  });
});
