/**
 * Conversations and their members in the database (ADR-0020, slice M21-1a): a conversation's rows
 * are readable by its members only, and the database refuses to admit a person the sender may not
 * reach (L-055 j), whatever the application does.
 */
import { canStartConversation } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  EITHER_MODE_TYPES,
  USER_ONLY_TYPES,
} from '../src/platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
/** Every party type whose people can sign in. */
const LOGIN_TYPES = [...USER_ONLY_TYPES, ...EITHER_MODE_TYPES];

let fixture: MigratedPostgres;
let database: Database;
const people = new Map<string, Person>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

async function seatAs(name: string, partyType: string): Promise<void> {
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
const as = <T>(
  name: string,
  work: (tx: TenantTransaction) => Promise<T>,
  override: Partial<{ projectId: string; participantId: string; userId: string | undefined }> = {},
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

const pairOf = (a: string, b: string): string => [who(a).userId, who(b).userId].sort().join(':');

const insertConversation = (tx: TenantTransaction, by: string, id: string, dm?: string) =>
  tx.execute(sql`
    insert into chat_conversation
      (id, tenant_id, project_id, kind, title, dm_key, created_by, created_by_participant_id)
    values (${id}, ${TENANT}, ${PROJECT}, ${dm === undefined ? 'channel' : 'dm'},
      ${dm === undefined ? 'Site' : null}, ${dm ?? null}, ${who(by).userId},
      ${who(by).participantId})`);

const insertMember = (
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
async function channel(by: string, others: string[] = []): Promise<string> {
  const id = randomUUID();
  await as(by, async (tx) => {
    await insertConversation(tx, by, id);
    await insertMember(tx, by, id, by, { role: 'admin' });
    for (const other of others) await insertMember(tx, by, id, other);
  });
  return id;
}

async function direct(by: string, to: string): Promise<string> {
  const id = randomUUID();
  await as(by, async (tx) => {
    await insertConversation(tx, by, id, pairOf(by, to));
    await insertMember(tx, by, id, by);
    await insertMember(tx, by, id, to);
  });
  return id;
}

/** The constraint or SQLSTATE that refused the work, or `done`. */
async function outcome(work: Promise<unknown>): Promise<string> {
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

const REFUSED = 'chat_party_not_reachable';
const NOT_ADMIN = 'chat_member_not_admin';

const visible = async (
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

const NOTHING = { conversations: 0, members: 0 };

beforeAll(async () => {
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
}, 120_000);

afterAll(async () => {
  await fixture.stop();
});

describe('a conversation is readable by its members only', () => {
  let conversation: string;
  beforeAll(async () => {
    conversation = await direct('lead_consultant', 'main_contractor');
  });

  it('shows both members the conversation and its two seats', async () => {
    for (const member of ['lead_consultant', 'main_contractor']) {
      expect(await visible(member, conversation)).toEqual({ conversations: 1, members: 2 });
    }
  });

  it('shows nobody else anything, whatever their party', async () => {
    for (const outsider of ['developer', 'supervision_consultant', 'contractor_two']) {
      expect(await visible(outsider, conversation)).toEqual(NOTHING);
    }
  });

  it('shows nothing without the signed-in user', async () => {
    expect(await visible('lead_consultant', conversation, { userId: undefined })).toEqual(NOTHING);
  });

  it('shows nothing to a member who now acts for another company', async () => {
    const other = who('contractor_two').participantId;
    expect(await visible('lead_consultant', conversation, { participantId: other })).toEqual(
      NOTHING,
    );
  });

  it('shows nothing through another project', async () => {
    expect(await visible('lead_consultant', conversation, { projectId: OTHER_PROJECT })).toEqual(
      NOTHING,
    );
  });

  it('shows nothing to a member who left, and still shows the other', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);
    await as('main_contractor', (tx) =>
      tx.execute(
        sql`update chat_member set left_at = now() where conversation_id = ${id} and user_id = ${who('main_contractor').userId}`,
      ),
    );

    expect(await visible('main_contractor', id)).toEqual(NOTHING);
    expect((await visible('lead_consultant', id)).conversations).toBe(1);
  });
});

describe('who may be admitted', () => {
  const pairs = LOGIN_TYPES.flatMap((from) =>
    LOGIN_TYPES.filter((to) => to !== from).map((to) => [from, to] as const),
  );

  // The database and @pm/policy hold the rule twice: this compares them for every pair.
  it.each(pairs)('%s starting with %s agrees with the policy', async (from, to) => {
    const party = (partyTypeId: string) => ({
      partyTypeId,
      participantStatus: 'active',
      accessMode: 'user',
    });
    const expected = canStartConversation(party(from), [party(to)]).allowed ? 'done' : REFUSED;

    const id = randomUUID();
    const found = await outcome(
      as(from, async (tx) => {
        await insertConversation(tx, from, id);
        await insertMember(tx, from, id, from, { role: 'admin' });
        await insertMember(tx, from, id, to);
      }),
    );

    expect(found).toBe(expected);
  });

  it('lets a contractor a consultant added read, and shows both seats', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);

    expect(await visible('main_contractor', id)).toEqual({ conversations: 1, members: 2 });
  });

  it('does not let a contractor who administers a channel bring in the client', async () => {
    const id = await channel('main_contractor');

    const add = as('main_contractor', (tx) => insertMember(tx, 'main_contractor', id, 'developer'));

    expect(await outcome(add)).toBe(REFUSED);
  });

  it('does not let an ordinary member add anyone', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);

    const add = as('main_contractor', (tx) =>
      insertMember(tx, 'main_contractor', id, 'contractor_two'),
    );

    expect(await outcome(add)).toBe(NOT_ADMIN);
  });

  it('does not let anyone but a founder or an administrator make an administrator', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);
    const asMember = as('main_contractor', (tx) =>
      insertMember(tx, 'main_contractor', id, 'contractor_two', { role: 'admin' }),
    );
    const inDirect = as('pmc', async (tx) => {
      const dm = randomUUID();
      await insertConversation(tx, 'pmc', dm, pairOf('pmc', 'contractor_two'));
      await insertMember(tx, 'pmc', dm, 'pmc', { role: 'admin' });
      await insertMember(tx, 'pmc', dm, 'contractor_two');
    });

    expect(await outcome(asMember)).toBe(NOT_ADMIN);
    expect(await outcome(inDirect)).toBe(NOT_ADMIN);
  });

  it.each([
    ['as having left', sql`now(), 0, true, null`],
    ['with messages marked read', sql`null, 9, true, null`],
    ['with read receipts off', sql`null, 0, false, null`],
    ['muted', sql`null, 0, true, now()`],
  ])('refuses to add a person %s', async (_name, state) => {
    const id = await channel('lead_consultant');

    const add = as('lead_consultant', (tx) =>
      tx.execute(sql`
        insert into chat_member
          (tenant_id, project_id, conversation_id, user_id, participant_id, added_by,
           left_at, last_read_seq, receipts_visible, muted_until)
        values (${TENANT}, ${PROJECT}, ${id}, ${who('main_contractor').userId},
          ${who('main_contractor').participantId}, ${who('lead_consultant').userId}, ${state})`),
    );

    expect(await outcome(add)).toBe('chat_member_not_new');
  });

  it('does not let a contractor bring a client back who left', async () => {
    const id = await channel('main_contractor');
    await as('main_contractor', (tx) =>
      insertMember(tx, 'main_contractor', id, 'lead_consultant', { role: 'admin' }),
    );
    await as('lead_consultant', (tx) => insertMember(tx, 'lead_consultant', id, 'developer'));
    await as('developer', (tx) =>
      tx.execute(
        sql`update chat_member set left_at = now() where conversation_id = ${id} and user_id = ${who('developer').userId}`,
      ),
    );

    const back = as('main_contractor', (tx) =>
      tx.execute(
        sql`update chat_member set left_at = null where conversation_id = ${id} and user_id = ${who('developer').userId}`,
      ),
    );

    expect(await outcome(back)).toBe(REFUSED);
  });

  it('does not let an outsider add anyone, themselves included', async () => {
    const id = await channel('lead_consultant');

    for (const [by, member] of [
      ['main_contractor', 'main_contractor'],
      ['main_contractor', 'contractor_two'],
    ] as const) {
      expect(await outcome(as(by, (tx) => insertMember(tx, by, id, member)))).toBe(NOT_ADMIN);
    }
  });

  it('does not let a creator leave themselves out of the first row', async () => {
    const id = randomUUID();
    const work = as('lead_consultant', async (tx) => {
      await insertConversation(tx, 'lead_consultant', id);
      await insertMember(tx, 'lead_consultant', id, 'main_contractor');
    });

    expect(await outcome(work)).toBe(NOT_ADMIN);
  });

  it('keeps a direct message to its two people', async () => {
    const id = await direct('mep_consultant', 'main_contractor');

    expect(
      await outcome(
        as('mep_consultant', (tx) => insertMember(tx, 'mep_consultant', id, 'contractor_two')),
      ),
    ).toBe('chat_member_dm_pair');
  });

  // Without this, anyone could take the pair's one key and shut the other out for good.
  it('refuses a direct message that does not hold both its people', async () => {
    const work = as('contractor_two', async (tx) => {
      const id = randomUUID();
      await insertConversation(tx, 'contractor_two', id, pairOf('contractor_two', 'developer'));
      await insertMember(tx, 'contractor_two', id, 'contractor_two');
    });

    expect(await outcome(work)).toBe('chat_dm_incomplete');
    expect(await outcome(direct('developer', 'contractor_two'))).toBe('done');
  });

  it('does not let a direct message be left', async () => {
    const id = await direct('tpi_agency', 'main_contractor');

    const leave = as('tpi_agency', (tx) =>
      tx.execute(
        sql`update chat_member set left_at = now() where conversation_id = ${id} and user_id = ${who('tpi_agency').userId}`,
      ),
    );

    expect(await outcome(leave)).toBe('chat_member_dm_pair');
  });

  it('refuses a person seated under a party that is not theirs', async () => {
    const work = as('main_contractor', async (tx) => {
      const id = randomUUID();
      await insertConversation(tx, 'main_contractor', id);
      await insertMember(tx, 'main_contractor', id, 'main_contractor');
      await insertMember(tx, 'main_contractor', id, 'developer', {
        participantId: who('contractor_two').participantId,
      });
    });

    expect(await outcome(work)).toBe(REFUSED);
  });

  it.each([
    ['the other person is suspended', 'contractor_two'],
    ['the sender is suspended', 'lead_consultant'],
  ])('refuses when %s', async (_name, suspended) => {
    await run(`update participants set status = 'suspended' where id = $1`, [
      who(suspended).participantId,
    ]);
    try {
      expect(await outcome(direct('lead_consultant', 'contractor_two'))).toBe(REFUSED);
    } finally {
      await run(`update participants set status = 'active' where id = $1`, [
        who(suspended).participantId,
      ]);
    }
  });

  it('lets only a member change their own read state', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);

    const other = as('lead_consultant', (tx) =>
      tx.execute(
        sql`update chat_member set last_read_seq = 9 where conversation_id = ${id} and user_id = ${who('main_contractor').userId}`,
      ),
    );

    expect(await outcome(other)).toBe('chat_member_not_yours');
  });

  it('lets a channel administrator, and no other member, take a person out', async () => {
    const id = await channel('lead_consultant', ['main_contractor', 'contractor_two']);
    const remove = (by: string) =>
      as(by, (tx) =>
        tx.execute(
          sql`update chat_member set left_at = now() where conversation_id = ${id} and user_id = ${who('contractor_two').userId}`,
        ),
      );

    expect(await outcome(remove('main_contractor'))).toBe('chat_member_not_yours');
    expect(await outcome(remove('lead_consultant'))).toBe('done');
  });
});

describe('each guard is the one that holds', () => {
  /** Runs `test` with the change made by the superuser, and undoes it. */
  async function without(change: string, undo: string, test: () => Promise<void>): Promise<void> {
    await run(change);
    try {
      await test();
    } finally {
      await run(undo);
    }
  }

  it('shows a stranger the conversation once the member policy is gone', async () => {
    const id = await direct('supervision_consultant', 'main_contractor');

    await without(
      'alter policy mbr_membership on chat_conversation using (true)',
      'alter policy mbr_membership on chat_conversation using (chat_is_member(id))',
      async () => {
        expect((await visible('developer', id)).conversations).toBe(1);
      },
    );
    expect((await visible('developer', id)).conversations).toBe(0);
  });

  it('fails closed when the definer cannot read the members', async () => {
    const id = await direct('pmc', 'main_contractor');

    await without(
      'alter policy chat_member_pm_chat_read on chat_member using (false)',
      `alter policy chat_member_pm_chat_read on chat_member using (
         tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         and project_id = nullif(current_setting('app.project_id', true), '')::uuid)`,
      async () => {
        expect(await visible('pmc', id)).toEqual(NOTHING);
      },
    );
  });

  it('admits the client once the reach trigger is off', async () => {
    await without(
      'alter table chat_member disable trigger chat_member_reach_insert',
      'alter table chat_member enable trigger chat_member_reach_insert',
      async () => {
        expect(await outcome(direct('main_contractor', 'developer'))).toBe('done');
      },
    );
  });
});
