/**
 * A project with one person of every party that can sign in, and the statements a person's own
 * transaction runs against conversations and members. For the database tests of chat.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database } from '../../src/platform/database/database.js';
import {
  EITHER_MODE_TYPES,
  USER_ONLY_TYPES,
} from '../../src/platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
export const OTHER_PROJECT = randomUUID();
/** Every party type whose people can sign in. */
export const LOGIN_TYPES = [...USER_ONLY_TYPES, ...EITHER_MODE_TYPES];

let fixture: MigratedPostgres;
let database: Database;
const people = new Map<string, Person>();

export async function startChatWorld(): Promise<void> {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Annex', 'ANX')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  for (const type of LOGIN_TYPES) await seatAs(type, type);
  await seatAs('contractor_two', 'main_contractor');
}

export const stopChatWorld = (): Promise<void> => fixture.stop();

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

export const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

export async function seatAs(name: string, partyType: string): Promise<void> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  people.set(name, person);
}

/** A transaction as this person, as the request context binds it. */
export const as = <T>(
  name: string,
  work: (tx: TenantTransaction) => Promise<T>,
  override: Partial<{
    projectId: string;
    participantId: string;
    userId: string | undefined;
    partyOrgId: string;
  }> = {},
): Promise<T> => {
  const person = who(name);
  const scope = {
    tenantId: TENANT,
    projectId: PROJECT,
    participantId: person.participantId,
    userId: person.userId as string | undefined,
    ...override,
  };
  const { userId, ...rest } = scope;
  return database.withScope({ ...rest, ...(userId === undefined ? {} : { userId }) }, work);
};

export const pairOf = (a: string, b: string): string =>
  [who(a), who(b)]
    .map((person) => `${person.userId}:${person.participantId}`)
    .sort()
    .join('|');

export const insertConversation = (tx: TenantTransaction, by: string, id: string, dm?: string) =>
  tx.execute(sql`
    insert into chat_conversation
      (id, tenant_id, project_id, kind, title, dm_key, created_by, created_by_participant_id)
    values (${id}, ${TENANT}, ${PROJECT}, ${dm === undefined ? 'channel' : 'dm'},
      ${dm === undefined ? 'Site' : null}, ${dm ?? null}, ${who(by).userId},
      ${who(by).participantId})`);

export const insertMember = (
  tx: TenantTransaction,
  by: string,
  conversation: string,
  member: string,
  more: { role?: string; participantId?: string } = {},
) =>
  tx.execute(sql`
    insert into chat_member
      (tenant_id, project_id, conversation_id, user_id, participant_id, role, added_by)
    values (${TENANT}, ${PROJECT}, ${conversation}, ${who(member).userId},
      ${more.participantId ?? who(member).participantId}, ${more.role ?? 'member'},
      ${who(by).userId})`);

/** A channel its creator administers, with the others added one by one. */
export async function channel(by: string, others: string[] = []): Promise<string> {
  const id = randomUUID();
  await as(by, async (tx) => {
    await insertConversation(tx, by, id);
    await insertMember(tx, by, id, by, { role: 'admin' });
    for (const other of others) await insertMember(tx, by, id, other);
  });
  return id;
}

export async function direct(by: string, to: string): Promise<string> {
  const id = randomUUID();
  await as(by, async (tx) => {
    await insertConversation(tx, by, id, pairOf(by, to));
    await insertMember(tx, by, id, by);
    await insertMember(tx, by, id, to);
  });
  return id;
}

/** The constraint or SQLSTATE that refused the work, or `done`. */
export async function outcome(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'done';
  } catch (error) {
    let cause = error as { code?: string; constraint?: string; cause?: unknown } | undefined;
    while (cause !== undefined && cause.code === undefined) {
      cause = cause.cause as typeof cause;
    }
    if (cause === undefined) throw error;
    return cause.constraint ?? cause.code ?? 'unknown';
  }
}

export const REFUSED = 'chat_party_not_reachable';
export const NOT_ADMIN = 'chat_member_not_admin';

export const visible = async (
  name: string,
  conversation: string,
  override?: Parameters<typeof as>[2],
): Promise<{ conversations: number; members: number }> =>
  as(
    name,
    async (tx) => {
      const found = await tx.execute(sql`
        select (select count(*) from chat_conversation where id = ${conversation})::int as conversations,
          (select count(*) from chat_member where conversation_id = ${conversation})::int as members`);
      return found.rows[0] as { conversations: number; members: number };
    },
    override,
  );

export const NOTHING = { conversations: 0, members: 0 };
