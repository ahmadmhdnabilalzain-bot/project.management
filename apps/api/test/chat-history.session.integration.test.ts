/**
 * What a company reads of a channel's past (ADR-0020 D4): only what was written while it had a
 * member there. Held by row security, so every read of a message obeys it.
 */
import { HttpStatus } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
} from './support/chat-session.js';

let resident: Signed;

/** The number of the third message: where a company that joined after two begins. */
const THIRD = 3;

beforeAll(async () => {
  await startChatSession();
  resident = await signedIn('Resident', 'lead_consultant', undefined, 'resident_engineer');
});
afterAll(stopChatSession);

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
  (await read(who, id, query)).json<{ items: { body: string }[] }>().items.map((one) => one.body);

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
