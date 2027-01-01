/**
 * What a company reads of a channel's past (ADR-0020 D4): only what was written while it had a
 * member there. Held by row security, so every read of a message obeys it.
 */
import { HttpStatus } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser } from './support/auth-session-harness.js';
import { deliverChatNotices, noticesOf } from './support/chat-notices.js';
import {
  app,
  call,
  client,
  contractor,
  database,
  idOf,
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

let resident: Signed;

/** The number of the third message: where a company that joined after two begins. */
const THIRD = 3;
const HOLD_MS = 500;

beforeAll(async () => {
  await startChatSession();
  resident = await signedIn('Resident', 'lead_consultant', undefined, 'resident_engineer');
});
afterAll(stopChatSession);
// The send limit is not what is tried here.
beforeEach(() => run('delete from chat_rate_window'));

async function channelOf(...others: Signed[]): Promise<string> {
  const response = await call(resident, 'POST', '/channels', {
    title: 'Level 3 slab',
    memberIds: others.map((one) => one.person.userId),
  });
  expect(response.statusCode, response.body).toBe(HttpStatus.CREATED);
  return idOf(response);
}

const add = async (channel: string, member: Signed) => {
  const response = await call(
    resident,
    'PUT',
    `/channels/${channel}/members/${member.person.userId}`,
    {
      role: 'member',
    },
  );
  expect(response.statusCode, response.body).toBe(HttpStatus.OK);
};

const drop = async (channel: string, member: Signed) => {
  const response = await call(
    resident,
    'DELETE',
    `/channels/${channel}/members/${member.person.userId}`,
  );
  expect(response.statusCode, response.body).toBe(HttpStatus.NO_CONTENT);
};

const say = async (who: Signed, channel: string, body: string) => {
  const response = await post(who, channel, body);
  expect(response.statusCode, response.body).toBe(HttpStatus.CREATED);
  return idOf(response);
};

async function colleagueOf(of: Signed, role: string): Promise<Signed> {
  const person = await people.colleague(PROJECT, of.person, role);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

interface Seen {
  readonly unread: number;
  readonly lastMessageAt: string | null;
  readonly hidden: { beforeSeq: number; from: string | null; to: string }[];
}
const conversation = async (who: Signed, id: string): Promise<Seen> => {
  const list = await call(who, 'GET', '/conversations');
  const found = list
    .json<{ items: (Seen & { id: string })[] }>()
    .items.find((one) => one.id === id);
  if (found === undefined) throw new Error('The conversation is not in the list.');
  return found;
};

const bodies = async (who: Signed, id: string, query = '') =>
  (await read(who, id, query))
    .json<{ items: { body: string | null }[] }>()
    .items.map((one) => one.body);

/** What the database itself hands this person's seat, whatever a query asks for. */
const textsInDatabase = (who: Signed, id: string) =>
  database.withScope(
    {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: who.person.userId,
      participantId: who.person.participantId,
    },
    async (tx) => {
      const found = await tx.execute<{ body: string }>(
        sql`select body from chat_message_revision where conversation_id = ${id} order by chain_no`,
      );
      return found.rows.map((row) => row.body);
    },
  );

describe('a company new to a channel', () => {
  let id: string;
  beforeAll(async () => {
    id = await channelOf(contractor);
    await say(resident, id, 'one');
    await say(contractor, id, 'two');
    await add(id, client);
  });

  it('is shown nothing written before it joined', async () => {
    expect(await bodies(client, id)).toEqual([]);
    expect(await textsInDatabase(client, id)).toEqual([]);
    const seen = await conversation(client, id);
    expect(seen).toMatchObject({ unread: 0, lastMessageAt: null });
    expect(seen.hidden).toEqual([
      { beforeSeq: THIRD, from: null, to: expect.any(String) as string },
    ]);
  });

  it('reads, counts and syncs what comes after', async () => {
    await say(resident, id, 'three');

    expect(await bodies(client, id)).toEqual(['three']);
    expect(await bodies(client, id, '?changedAfter=0')).toEqual(['three']);
    expect(await textsInDatabase(client, id)).toEqual(['three']);
    const seen = await conversation(client, id);
    expect(seen.unread).toBe(1);
    expect(seen.lastMessageAt).not.toBeNull();
  });

  it('holds its next person to the same, and not the companies that were there', async () => {
    const secondClient = await colleagueOf(client, 'developer_representative');
    const secondContractor = await colleagueOf(contractor, 'project_manager');
    await add(id, secondClient);
    await add(id, secondContractor);

    expect(await bodies(secondClient, id)).toEqual(['three']);
    expect(await bodies(secondContractor, id)).toEqual(['one', 'two', 'three']);
    expect((await conversation(secondContractor, id)).hidden).toEqual([]);
    expect((await conversation(contractor, id)).hidden).toEqual([]);
  });
});

describe('a company that left and came back', () => {
  it('reads what it could before and what comes after, not what was written in between', async () => {
    const id = await channelOf(contractor);
    await say(resident, id, 'before');
    await drop(id, contractor);
    await say(resident, id, 'while away');
    await add(id, contractor);
    await say(resident, id, 'after');

    expect(await bodies(contractor, id)).toEqual(['before', 'after']);
    expect(await textsInDatabase(contractor, id)).toEqual(['before', 'after']);
    const seen = await conversation(contractor, id);
    expect(seen.unread).toBe(['before', 'after'].length);
    expect(seen.hidden).toEqual([
      { beforeSeq: THIRD, from: expect.any(String) as string, to: expect.any(String) as string },
    ]);
  });

  it('hides nothing when nothing was written while it was away', async () => {
    const id = await channelOf(contractor);
    await say(resident, id, 'before');
    await drop(id, contractor);
    await add(id, contractor);

    expect(await bodies(contractor, id)).toEqual(['before']);
    expect((await conversation(contractor, id)).hidden).toEqual([]);
  });
});

/** The person's seat ends the way the set-up screens end it: nobody touches the channel. */
const endSeat = (who: Signed) =>
  database.withTenant(TENANT, (tx) =>
    tx.execute(sql`update project_members set deleted_at = now()
      where user_id = ${who.person.userId} and project_id = ${PROJECT}`),
  );

describe('a company whose only person in the channel lost their seat', () => {
  it('is away from then on, though nobody removed them from the channel', async () => {
    const firm = await signedIn('Firm', 'supervision_consultant');
    const id = await channelOf(contractor, firm);
    await say(resident, id, 'while seated');
    await endSeat(firm);
    await say(resident, id, 'with nobody of the firm');
    const successor = await colleagueOf(firm, 'consultant_document_controller');
    await add(id, successor);
    await say(resident, id, 'after');

    expect(await bodies(successor, id)).toEqual(['while seated', 'after']);
    expect((await conversation(successor, id)).hidden).toHaveLength(1);
  });
});

describe('a person added while their seat is being ended', () => {
  it('does not leave their company counted as there', async () => {
    const firm = await signedIn('Leaving', 'supervision_consultant');
    const id = await channelOf(contractor);
    const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
    const { promise: written, resolve: wrote } = Promise.withResolvers<undefined>();
    const ending = database.withTenant(TENANT, async (tx) => {
      await tx.execute(sql`update project_members set deleted_at = now()
        where user_id = ${firm.person.userId} and project_id = ${PROJECT}`);
      wrote(undefined);
      await held;
    });
    await written;
    const admitting = call(resident, 'PUT', `/channels/${id}/members/${firm.person.userId}`, {
      role: 'member',
    });
    // Long enough for the admission to reach the seat it has to wait for.
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
    release(undefined);
    await ending;
    await admitting;

    const { rows } = await run(
      `select 1 from chat_company_window w join project_members s on s.participant_id = w.participant_id
        where w.conversation_id = $1 and s.user_id = $2 and w.to_seq is null`,
      [id, firm.person.userId],
    );
    expect(rows).toEqual([]);
  });
});

describe('a text changed while a company was away', () => {
  const change = async (method: 'PATCH' | 'DELETE', messageId: string, body?: string) => {
    const response = await call(
      resident,
      method,
      `/messages/${messageId}`,
      body === undefined ? undefined : { body },
      { 'if-match': '"1"' },
    );
    expect(response.statusCode, response.body).toBe(HttpStatus.OK);
  };

  it('is still read as it was, and a removal is still a removal', async () => {
    const id = await channelOf(contractor);
    const corrected = await say(resident, id, 'as first written');
    const withdrawn = await say(resident, id, 'to be withdrawn');
    await drop(id, contractor);
    await change('PATCH', corrected, 'rewritten while they were away');
    await change('DELETE', withdrawn);
    await add(id, contractor);

    expect(await bodies(contractor, id)).toEqual(['as first written', null]);
    expect(await textsInDatabase(contractor, id)).not.toContain('rewritten while they were away');
    expect(await bodies(resident, id)).toEqual(['rewritten while they were away', null]);
  });
});

describe('a notice of a message', () => {
  it('does not go to a company that joined after it was written', async () => {
    const newcomer = await signedIn('Newcomer', 'supervision_consultant');
    const id = await channelOf(contractor);
    await say(resident, id, 'before they came');
    await add(id, newcomer);

    await deliverChatNotices();

    expect(await noticesOf(contractor, id)).toHaveLength(1);
    expect(await noticesOf(newcomer, id)).toEqual([]);
  });
});
