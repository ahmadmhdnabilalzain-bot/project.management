/** Seats of channel members: a move to another company, and changes that happen at the same time. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { endMember, type PeopleActor } from '../src/modules/tenancy/services/company-access.js';
import { chainLockKey } from '../src/platform/audit/audit-writer.js';
import { CompanyPeopleRepository } from '../src/modules/tenancy/repositories/company-people.repository.js';
import {
  app,
  call,
  database,
  fixture,
  idOf,
  OTHER_PROJECT,
  people,
  post,
  PROJECT,
  read,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
} from './support/chat-session.js';

/** A consultant whose role may open channels. */
let resident: Signed;

beforeAll(async () => {
  await startChatSession();
  resident = await signedIn('Resident', 'lead_consultant', undefined, 'resident_engineer');
});
afterAll(stopChatSession);

const create = (who: Signed, ...others: Signed[]) =>
  call(who, 'POST', '/channels', {
    title: 'Level 3 slab',
    memberIds: others.map((one) => one.person.userId),
  });

const channelOf = async (who: Signed, ...others: Signed[]): Promise<string> => {
  const response = await create(who, ...others);
  expect(response.statusCode, response.body).toBe(201);
  return idOf(response);
};

const put = (who: Signed, channel: string, member: Signed) =>
  call(who, 'PUT', `/channels/${channel}/members/${member.person.userId}`, { role: 'member' });

const say = async (who: Signed, channel: string, body: string): Promise<void> => {
  const response = await post(who, channel, body);
  expect(response.statusCode, response.body).toBe(201);
};

const bodies = async (who: Signed, channel: string): Promise<string[]> => {
  const response = await read(who, channel);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ items: { body: string }[] }>().items.map((one) => one.body);
};

const namesIn = async (channel: string): Promise<string[]> =>
  (await call(resident, 'GET', `/conversations/${channel}/members`))
    .json<{ items: { name: string }[] }>()
    .items.map((one) => one.name);

/** The person's seat ends the way the set-up screens end it: nobody touches the channel. */
const endSeat = (who: Signed) =>
  database.withTenant(TENANT, (tx) =>
    tx.execute(sql`update project_members set deleted_at = now()
      where user_id = ${who.person.userId} and project_id = ${PROJECT} and deleted_at is null`),
  );

const rowsOf = async (channel: string, who: Signed) =>
  (
    await run<{ present: boolean }>(
      `select left_at is null as present from chat_member
        where conversation_id = $1 and user_id = $2 order by joined_at`,
      [channel, who.person.userId],
    )
  ).rows.map((row) => row.present);

describe('a person who moved to another company', () => {
  it.each([
    ['still counted as there', false],
    ['taken out before the move', true],
  ])('is added again as a new member, having been %s', async (_case, removedFirst) => {
    const mover = await signedIn('Mover', 'main_contractor');
    const channel = await channelOf(resident, mover);
    await say(resident, channel, 'to the first company');
    if (removedFirst) {
      await call(resident, 'DELETE', `/channels/${channel}/members/${mover.person.userId}`);
    }
    await endSeat(mover);
    await people.secondCompany(mover.person, PROJECT);
    await say(resident, channel, 'between the two');

    const added = await put(resident, channel, mover);

    expect(added.statusCode, added.body).toBe(200);
    await say(resident, channel, 'to the second company');
    expect(await bodies(mover, channel)).toEqual(['to the second company']);
    expect((await namesIn(channel)).filter((name) => name === 'Mover')).toHaveLength(1);
    expect(await rowsOf(channel, mover)).toEqual([false, true]);
    await say(mover, channel, 'from the second company');
    // Writing and reading move the mark of the seat in use only. The one that ended read nothing.
    const marked = await call(mover, 'PUT', `/conversations/${channel}/read`, {
      lastReadSeq: 4,
    });
    expect(marked.statusCode, marked.body).toBe(200);
    const marks = await run<{ seq: number }>(
      `select last_read_seq::int as seq from chat_member
        where conversation_id = $1 and user_id = $2 order by joined_at`,
      [channel, mover.person.userId],
    );
    expect(marks.rows.map((row) => row.seq)).toEqual([0, 4]);
    const dropped = await call(
      resident,
      'DELETE',
      `/channels/${channel}/members/${mover.person.userId}`,
    );
    expect(dropped.statusCode, dropped.body).toBe(204);
    expect(await rowsOf(channel, mover)).toEqual([false, false]);
  });
});

describe('two people who open channels naming each other', () => {
  it('are all answered', async () => {
    // Two who open no other channel: each has a limit on how many they may open.
    const opener = () => signedIn('Opener', 'lead_consultant', undefined, 'resident_engineer');
    const [one, two] = [await opener(), await opener()];

    const answers = await Promise.all(
      Array.from({ length: 9 }, () => [create(one, two), create(two, one)]).flat(),
    );

    expect(answers.map((response) => response.statusCode)).toEqual(Array(18).fill(201));
  });
});

/** A message being written: its transaction holds the conversation's row. */
async function whileAMessageIsWritten<T>(
  channel: string,
  change: () => PromiseLike<T>,
  thenTheSender: (query: (text: string) => Promise<unknown>) => Promise<unknown>,
): Promise<T> {
  const sender = await fixture.adminPool.connect();
  try {
    await sender.query('begin');
    await sender.query('select 1 from chat_conversation where id = $1 for no key update', [
      channel,
    ]);
    const changing = Promise.resolve(change());
    await vi.waitFor(async () => {
      const { rows } = await run(
        `select 1 from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
      );
      expect(rows).not.toEqual([]);
    });
    await thenTheSender((text) => sender.query(text, [channel]));
    await sender.query('commit');
    return await changing;
  } finally {
    await sender.query('rollback');
    sender.release();
  }
}

describe('a change of members while a message is being written', () => {
  it('waits for the message before it moves the window of a seat that ends', async () => {
    const leaving = await signedIn('Leaving', 'main_contractor');
    const channel = await channelOf(resident, leaving);

    await whileAMessageIsWritten(
      channel,
      () => endSeat(leaving),
      (query) => query('update chat_conversation set next_seq = next_seq + 1 where id = $1'),
    );

    const { rows } = await run<{ to_seq: string }>(
      `select to_seq from chat_company_window
        where conversation_id = $1 and participant_id = $2`,
      [channel, leaving.person.participantId],
    );
    expect(rows.map((row) => Number(row.to_seq))).toEqual([2]);
  });

  it('takes the conversation before the lock a send takes after it', async () => {
    const joining = await signedIn('Joining', 'main_contractor');
    const channel = await channelOf(resident);

    const added = await whileAMessageIsWritten(
      channel,
      () => put(resident, channel, joining),
      (query) => query('select pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))'),
    );

    expect(added.statusCode, added.body).toBe(200);
  });
});

describe('a suspended company', () => {
  it('goes on reading its channel and writes nothing', async () => {
    const held = await signedIn('Held', 'main_contractor');
    const channel = await channelOf(resident, held);
    await run(`update participants set status = 'suspended', updated_at = now() where id = $1`, [
      held.person.participantId,
    ]);
    await say(resident, channel, 'written after the suspension');

    expect(await bodies(held, channel)).toEqual(['written after the suspension']);
    expect((await post(held, channel, 'an answer')).statusCode).toBe(403);
  });
});

describe('the list of a company that was away for a while', () => {
  it('is ordered and dated by the last message it may see, not by the ones it may not', async () => {
    const away = await signedIn('Away', 'main_contractor');
    const older = await channelOf(resident, away);
    const newer = await channelOf(resident, away);
    await say(resident, older, 'before they left');
    await say(resident, newer, 'on top when they left');
    const seen = (await call(away, 'GET', '/conversations')).json<Listed>().items;
    // The one whose hidden message comes next is below, so that a moved order shows.
    expect(seen.map((one) => one.id)).toEqual([newer, older]);

    const left = await call(resident, 'DELETE', `/channels/${older}/members/${away.person.userId}`);
    expect(left.statusCode, left.body).toBe(204);
    await say(resident, older, 'while they were away');
    expect((await put(resident, older, away)).statusCode).toBe(200);

    const after = (await call(away, 'GET', '/conversations')).json<Listed>().items;
    expect(after.map((one) => [one.id, one.lastMessageAt])).toEqual(
      seen.map((one) => [one.id, one.lastMessageAt]),
    );
  });
});

describe('the seats of a person, as ending a membership reads them', () => {
  it('come in the order of their projects, whichever was taken first', async () => {
    // One order for the locks of all of them, for everybody who ends a membership.
    const [first, second] = [PROJECT, OTHER_PROJECT].sort() as [string, string];
    const person = await people.seat(second);
    await people.alsoSeat(person, first);

    const seats = await database.withTenant(TENANT, async (tx) => {
      // An index would give this order by itself; read the table as it was written instead.
      await tx.execute(sql`set local enable_indexscan = off`);
      await tx.execute(sql`set local enable_indexonlyscan = off`);
      await tx.execute(sql`set local enable_bitmapscan = off`);
      return new CompanyPeopleRepository().seatsOf(tx, person.userId, person.organisationId);
    });

    expect(seats.map((seat) => seat.projectId)).toEqual([first, second]);
  });
});

describe('ending a membership while a colleague of the same person is being admitted', () => {
  it('holds no lock of the audit chain while it still waits for a project', async () => {
    const [first, second] = [PROJECT, OTHER_PROJECT].sort() as [string, string];
    const leaving = await people.seat(second);
    await people.alsoSeat(leaving, first);
    const membership = await run<{ id: string }>(
      'select id from memberships where user_id = $1 and organisation_id = $2',
      [leaving.userId, leaving.organisationId],
    );
    // Loaded once the app stands: at the top of the file it would reorder the module cycle.
    const { CompanyMemberService } =
      await import('../src/modules/tenancy/services/company-member.service.js');
    const writers = app.app.get(CompanyMemberService);
    const admission = await fixture.adminPool.connect();
    try {
      // An admission holds its project's seat lock and takes the audit chain's lock after it.
      await admission.query('begin');
      await admission.query(`set local lock_timeout = '5s'`);
      await admission.query('select chat_seat_lock($1, $2, $3, true)', [
        TENANT,
        second,
        leaving.userId,
      ]);
      const ending = database.withTenant(TENANT, (tx) =>
        endMember(
          writers,
          tx,
          { tenantId: TENANT, userId: resident.person.userId } as PeopleActor,
          {
            companyId: leaving.organisationId,
            membershipId: membership.rows[0]?.id ?? '',
            userId: leaving.userId,
          },
        ),
      );
      ending.catch(() => undefined);
      await vi.waitFor(async () => {
        const { rows } = await run(
          `select 1 from pg_stat_activity
            where wait_event_type = 'Lock' and datname = current_database()`,
        );
        expect(rows).not.toEqual([]);
      });
      await admission.query(`select pg_advisory_xact_lock(${chainLockKey(TENANT).toString()})`);
      await admission.query('commit');
      await ending;
    } finally {
      await admission.query('rollback');
      admission.release();
    }
    const left = await run(
      'select 1 from project_members where user_id = $1 and deleted_at is null',
      [leaving.userId],
    );
    expect(left.rows).toEqual([]);
  });
});

interface Listed {
  readonly items: readonly { readonly id: string; readonly lastMessageAt: string | null }[];
}

describe('the trigger that follows a seat', () => {
  it('leaves the project the transaction was scoped to as it was', async () => {
    const leaver = await signedIn('Leaver', 'main_contractor');
    const elsewhere = '0190c7a1-0000-7000-8000-00000000beef';
    const client = await fixture.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.project_id', $1, true)`, [elsewhere]);
      await client.query(`update project_members set deleted_at = now() where user_id = $1`, [
        leaver.person.userId,
      ]);
      const scoped = await client.query<{ project: string }>(
        `select current_setting('app.project_id') as project`,
      );
      expect(scoped.rows[0]?.project).toBe(elsewhere);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
