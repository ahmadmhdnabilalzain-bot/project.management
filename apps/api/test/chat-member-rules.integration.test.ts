/**
 * What the database refuses on behalf of a suspended company, an outsider and a channel that holds
 * the client side (ADR-0005 Amendment 10, slice M21-1a).
 */
import { randomUUID } from 'node:crypto';
import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  channel,
  direct,
  insertConversation,
  insertMember,
  NOT_ADMIN,
  outcome,
  pairOf,
  PROJECT,
  REFUSED,
  run,
  startChatWorld,
  stopChatWorld,
  TENANT,
  who,
} from './support/chat-world.js';

beforeAll(startChatWorld, 120_000);
afterAll(stopChatWorld);

const setMember = (by: string, conversation: string, member: string, change: SQL) =>
  as(by, (tx) =>
    tx.execute(sql`update chat_member set ${change}
      where conversation_id = ${conversation} and user_id = ${who(member).userId}`),
  );
const leave = (by: string, conversation: string, member = by) =>
  setMember(by, conversation, member, sql`left_at = now()`);
const comeBack = (by: string, conversation: string, member: string) =>
  setMember(by, conversation, member, sql`left_at = null`);
const makeAdmin = (by: string, conversation: string, member: string) =>
  setMember(by, conversation, member, sql`role = 'admin'`);
const add = (by: string, conversation: string, member: string, role = 'member') =>
  as(by, (tx) => insertMember(tx, by, conversation, member, { role }));

/** Runs the work while the company of `name` is as `change` leaves it. */
async function whileCompany(
  name: string,
  change: string,
  work: () => Promise<void>,
): Promise<void> {
  const id = who(name).participantId;
  await run(`update participants set ${change} where id = $1`, [id]);
  try {
    await work();
  } finally {
    await run(
      `update participants set status = 'active', access_mode = 'user', deleted_at = null
        where id = $1`,
      [id],
    );
  }
}

/** What two transactions end in when the second starts after the first wrote and before it ends. */
async function whileHolding(
  name: string,
  first: Parameters<typeof as>[1],
  second: () => Promise<unknown>,
): Promise<[string, string]> {
  const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
  const { promise: written, resolve: wrote } = Promise.withResolvers<undefined>();
  const one = outcome(
    as(name, async (tx) => {
      await first(tx);
      wrote(undefined);
      await held;
    }),
  );
  await written;
  const two = outcome(second());
  await new Promise((resolve) => setTimeout(resolve, 500));
  release(undefined);
  return [await one, await two];
}

describe.each([
  ['suspended', `status = 'suspended'`],
  ['removed', `deleted_at = now()`],
])('a company that is %s', (_name, change) => {
  it('opens no conversation and takes nobody out of one', async () => {
    const id = await channel('tpi_agency', ['testing_lab']);

    await whileCompany('tpi_agency', change, async () => {
      expect(await outcome(leave('tpi_agency', id, 'testing_lab'))).toBe('chat_member_not_yours');
      expect(
        await outcome(as('tpi_agency', (tx) => insertConversation(tx, 'tpi_agency', randomUUID()))),
      ).toBe('chat_party_not_reachable');
    });
  });

  it('neither adds nor brings back anyone to a channel its person administers', async () => {
    const id = await channel('tpi_agency', ['testing_lab', 'main_contractor']);
    await leave('testing_lab', id);

    await whileCompany('tpi_agency', change, async () => {
      expect(await outcome(add('tpi_agency', id, 'contractor_two'))).toBe(
        'chat_party_not_reachable',
      );
      // The guard of the row answers first, before the reach trigger.
      expect(await outcome(comeBack('tpi_agency', id, 'testing_lab'))).toBe(
        'chat_member_not_yours',
      );
    });
  });

  it('still marks what its person has read', async () => {
    const id = await channel('lead_consultant', ['tpi_agency']);

    await whileCompany('tpi_agency', change, async () => {
      expect(await outcome(setMember('tpi_agency', id, 'tpi_agency', sql`last_read_seq = 1`))).toBe(
        'done',
      );
    });
  });
});

describe('a person who is not in a conversation', () => {
  it('learns nothing from adding to it, not even that it is a direct message', async () => {
    const dm = await direct('pmc', 'main_contractor');
    const group = await channel('pmc');

    for (const [conversation, member] of [
      [dm, 'contractor_two'],
      [dm, 'main_contractor'],
      [group, 'contractor_two'],
      [randomUUID(), 'contractor_two'],
    ] as const) {
      expect(await outcome(add('developer', conversation, member))).toBe(NOT_ADMIN);
    }
  });
});

describe('guards of admission', () => {
  it('refuses a member written as added by somebody else', async () => {
    const id = await channel('lead_consultant');

    const forged = as('lead_consultant', (tx) =>
      tx.execute(sql`insert into chat_member
        (tenant_id, project_id, conversation_id, user_id, participant_id, added_by)
        values (${TENANT}, ${PROJECT}, ${id}, ${who('pmc').userId}, ${who('pmc').participantId},
          ${who('main_contractor').userId})`),
    );

    expect(await outcome(forged)).toBe('42501');
  });

  it('refuses a person whose seat was removed', async () => {
    const id = await channel('lead_consultant');
    const { userId } = who('testing_lab');
    await run(`update project_members set deleted_at = now() where user_id = $1`, [userId]);
    try {
      expect(await outcome(add('lead_consultant', id, 'testing_lab'))).toBe(REFUSED);
    } finally {
      await run(`update project_members set deleted_at = null where user_id = $1`, [userId]);
    }
  });
});

describe('a company without logins', () => {
  it('can never hold a seat, by a key of the schema', async () => {
    await expect(
      run(`update participants set access_mode = 'record_only' where id = $1`, [
        who('testing_lab').participantId,
      ]),
    ).rejects.toMatchObject({ constraint: 'project_members_participant_user_mode_fk' });
  });

  it('opens no conversation', async () => {
    const organisation = randomUUID();
    const participant = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, legal_name_ar, party_types)
       values ($1, $2, 'On record', 'على السجل', '{domestic_subcontractor}')`,
      [organisation, TENANT],
    );
    await run(
      `insert into participants
         (id, tenant_id, project_id, organisation_id, party_type, status, access_mode)
       values ($1, $2, $3, $4, 'domestic_subcontractor', 'active', 'record_only')`,
      [participant, TENANT, PROJECT, organisation],
    );

    const open = as(
      'main_contractor',
      (tx) => insertConversation(tx, 'main_contractor', randomUUID()),
      { participantId: participant },
    );

    expect(await outcome(open)).toBe('chat_party_not_reachable');
  });
});

describe('a channel that holds somebody of the client side', () => {
  /** A consultant's channel with the client in it, and a contractor who also administers it. */
  async function withClient(others: string[] = []): Promise<string> {
    const id = await channel('lead_consultant', ['developer', ...others]);
    await add('lead_consultant', id, 'main_contractor', 'admin');
    return id;
  }

  it('lets a contractor administrator add only people of their own company', async () => {
    const id = await withClient();

    expect(await outcome(add('main_contractor', id, 'contractor_two'))).toBe(REFUSED);
    expect(await outcome(add('lead_consultant', id, 'contractor_two'))).toBe('done');
  });

  it('lets a contractor administrator remove and bring back only their own', async () => {
    const id = await withClient(['contractor_two']);

    for (const other of ['lead_consultant', 'developer', 'contractor_two']) {
      expect(await outcome(leave('main_contractor', id, other))).toBe(REFUSED);
    }
    await leave('contractor_two', id);
    expect(await outcome(comeBack('main_contractor', id, 'contractor_two'))).toBe(REFUSED);
  });

  it('lets a contractor administrator name or unname only their own', async () => {
    const id = await withClient(['contractor_two']);
    const unname = (member: string) =>
      setMember('main_contractor', id, member, sql`role = 'member'`);

    expect(await outcome(unname('lead_consultant'))).toBe(REFUSED);
    expect(await outcome(makeAdmin('main_contractor', id, 'developer'))).toBe(REFUSED);
    expect(await outcome(makeAdmin('main_contractor', id, 'contractor_two'))).toBe(REFUSED);
  });

  it('holds while the client is being added', async () => {
    const id = await channel('lead_consultant', ['pmc']);
    await add('lead_consultant', id, 'main_contractor', 'admin');

    const found = await whileHolding(
      'lead_consultant',
      (tx) => insertMember(tx, 'lead_consultant', id, 'developer'),
      () => leave('main_contractor', id, 'pmc'),
    );

    expect(found).toEqual(['done', REFUSED]);
  });

  it('leaves the consultant and the client side free to remove anyone', async () => {
    const id = await withClient(['contractor_two']);
    await makeAdmin('lead_consultant', id, 'developer');

    expect(await outcome(leave('developer', id, 'contractor_two'))).toBe('done');
    expect(await outcome(leave('lead_consultant', id, 'main_contractor'))).toBe('done');
  });

  it('leaves a channel without the client as free as before', async () => {
    const id = await channel('main_contractor', ['lead_consultant']);

    expect(await outcome(add('main_contractor', id, 'contractor_two'))).toBe('done');
    expect(await outcome(leave('main_contractor', id, 'lead_consultant'))).toBe('done');
  });
});

describe('the last administrator of a channel', () => {
  const LAST = 'chat_member_last_admin';

  it('neither leaves nor is demoted before naming another', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);

    expect(await outcome(leave('lead_consultant', id))).toBe(LAST);
    expect(
      await outcome(setMember('lead_consultant', id, 'lead_consultant', sql`role = 'member'`)),
    ).toBe(LAST);

    await makeAdmin('lead_consultant', id, 'main_contractor');
    expect(await outcome(leave('lead_consultant', id))).toBe('done');
  });

  it('holds when two administrators leave at once', async () => {
    const id = await channel('lead_consultant', ['main_contractor', 'contractor_two']);
    await makeAdmin('lead_consultant', id, 'main_contractor');
    const found = await whileHolding(
      'lead_consultant',
      (tx) =>
        tx.execute(sql`update chat_member set left_at = now()
          where conversation_id = ${id} and user_id = ${who('lead_consultant').userId}`),
      () => leave('main_contractor', id),
    );

    expect(found).toEqual(['done', LAST]);
  });

  it('is named by an administrator only', async () => {
    const id = await channel('lead_consultant', ['main_contractor', 'contractor_two']);

    expect(await outcome(makeAdmin('main_contractor', id, 'main_contractor'))).toBe(NOT_ADMIN);
    expect(await outcome(makeAdmin('main_contractor', id, 'contractor_two'))).toBe(
      'chat_member_not_yours',
    );
  });

  it('is never a member of a direct message', async () => {
    const id = await direct('tpi_agency', 'main_contractor');

    expect(await outcome(makeAdmin('tpi_agency', id, 'tpi_agency'))).toBe(NOT_ADMIN);
  });
});

describe('somebody who comes back', () => {
  it('is an ordinary member', async () => {
    const id = await channel('lead_consultant', ['pmc']);
    await makeAdmin('lead_consultant', id, 'pmc');
    await leave('pmc', id);

    await comeBack('lead_consultant', id, 'pmc');

    const found = await run(
      `select role from chat_member where conversation_id = $1 and user_id = $2`,
      [id, who('pmc').userId],
    );
    expect(found.rows).toEqual([{ role: 'member' }]);
    expect(await outcome(makeAdmin('pmc', id, 'pmc'))).toBe(NOT_ADMIN);
  });
});

describe('a direct message opened with RETURNING', () => {
  it('cannot return a conversation its creator is not yet in', async () => {
    const work = as('lead_consultant', (tx) =>
      tx.execute(sql`insert into chat_conversation
        (tenant_id, project_id, kind, dm_key, created_by, created_by_participant_id)
        values (${TENANT}, ${PROJECT}, 'dm', ${pairOf('lead_consultant', 'contractor_two')},
          ${who('lead_consultant').userId}, ${who('lead_consultant').participantId})
        returning id`),
    );

    expect(await outcome(work)).toBe('42501');
  });
});

describe('a person taken out of a channel', () => {
  const stillOut = async (conversation: string, member: string) => {
    const { rows } = await run(
      `select left_at is not null as out from chat_member
        where conversation_id = $1 and user_id = $2`,
      [conversation, who(member).userId],
    );
    return (rows as { out: boolean }[])[0]?.out;
  };

  it('cannot undo it with an update of their own that waited for the removal', async () => {
    const id = await channel('lead_consultant', ['pmc']);

    // Their statement starts while they are still a member, and waits for the removal's row lock.
    const ended = await whileHolding(
      'lead_consultant',
      (tx) =>
        tx.execute(sql`update chat_member set left_at = now()
          where conversation_id = ${id} and user_id = ${who('pmc').userId}`),
      () => comeBack('pmc', id, 'pmc'),
    );

    expect(ended).toEqual(['done', NOT_ADMIN]);
    expect(await stillOut(id, 'pmc')).toBe(true);
  });

  it('cannot undo it afterwards either, and an administrator can', async () => {
    const id = await channel('lead_consultant', ['pmc']);
    await leave('lead_consultant', id, 'pmc');

    await outcome(comeBack('pmc', id, 'pmc'));
    expect(await stillOut(id, 'pmc')).toBe(true);

    expect(await outcome(comeBack('lead_consultant', id, 'pmc'))).toBe('done');
    expect(await stillOut(id, 'pmc')).toBe(false);
  });
});
