/** Project channels through their routes, as people who really sign in. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deliverChatNotices, noticesOf } from './support/chat-notices.js';
import {
  call,
  client,
  contractor,
  idOf,
  outsider,
  post,
  read,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
} from './support/chat-session.js';

/** A consultant whose role may open channels. */
let resident: Signed;

beforeAll(async () => {
  await startChatSession();
  resident = await signedIn('Resident', 'lead_consultant', undefined, 'resident_engineer');
});
afterAll(stopChatSession);

const create = (who: Signed, title: string, ...others: Signed[]) =>
  call(who, 'POST', '/channels', { title, memberIds: others.map((one) => one.person.userId) });

const channelOf = async (who: Signed, ...others: Signed[]): Promise<string> => {
  const response = await create(who, 'Level 3 slab', ...others);
  expect(response.statusCode, response.body).toBe(201);
  return idOf(response);
};

const put = (who: Signed, channel: string, member: Signed, role = 'member') =>
  call(who, 'PUT', `/channels/${channel}/members/${member.person.userId}`, { role });

const drop = (who: Signed, channel: string, member: Signed) =>
  call(who, 'DELETE', `/channels/${channel}/members/${member.person.userId}`);

interface MemberList {
  readonly items: { readonly name: string; readonly role: string }[];
}
const members = async (who: Signed, channel: string) =>
  (await call(who, 'GET', `/conversations/${channel}/members`))
    .json<MemberList>()
    .items.map((one) => `${one.name}:${one.role}`);

const readOnlyFor = async (who: Signed, channel: string) => {
  const list = (await call(who, 'GET', '/conversations')).json<{
    items: { id: string; readOnly: boolean }[];
  }>();
  return list.items.find((one) => one.id === channel)?.readOnly;
};

const answer = (response: { statusCode: number; json(): unknown }) => [
  response.statusCode,
  (response.json() as { code?: string }).code,
];

describe('a new channel', () => {
  it('has its creator as administrator and the people named', async () => {
    const created = await create(resident, '  Level 3 slab  ', client, contractor);

    expect(created.statusCode, created.body).toBe(201);
    expect(created.json()).toMatchObject({ kind: 'channel', title: 'Level 3 slab' });
    expect(await members(client, idOf(created))).toEqual([
      'Client:member',
      'Contractor:member',
      'Resident:admin',
    ]);
  });

  it('is not opened with the client side by a contractor', async () => {
    const refused = await create(contractor, 'Direct line', client);

    expect(answer(refused)).toEqual([403, 'CHAT_PARTY_NOT_REACHABLE']);
    const left = await run(`select 1 from chat_conversation where title = 'Direct line'`);
    expect(left.rows).toEqual([]);
  });

  it('is not opened by a role without that permission, nor with a person outside', async () => {
    expect((await create(client, 'No permission')).statusCode).toBe(403);
    expect(answer(await create(resident, 'Outside', outsider))).toEqual([422, 'REFERENCE_INVALID']);
  });

  it('is not there for a person of another project', async () => {
    const id = await channelOf(resident, contractor);

    expect([403, 404]).toContain((await read(outsider, id)).statusCode);
    expect([403, 404]).toContain(
      (await call(outsider, 'GET', `/conversations/${id}/members`)).statusCode,
    );
  });
});

describe('opening channels', () => {
  it('has a limit of its own, which direct messages do not share', async () => {
    const busy = await signedIn('Busy', 'lead_consultant', undefined, 'resident_engineer');
    for (let n = 0; n < 10; n += 1) await channelOf(busy);

    const refused = await create(busy, 'One more');

    expect(answer(refused)).toEqual([429, 'RATE_LIMITED']);
    expect(refused.headers['retry-after']).toBeDefined();
    expect(
      (await call(busy, 'POST', '/dms', { targetUserId: client.person.userId })).statusCode,
    ).toBe(201);
  });
});

describe('the members of a channel', () => {
  it('are added, named and removed by its administrator only', async () => {
    const other = await signedIn('Other', 'main_contractor');
    const id = await channelOf(resident, contractor);

    expect((await put(contractor, id, other)).statusCode).toBe(403);
    expect((await put(resident, id, other)).statusCode).toBe(200);
    expect((await drop(contractor, id, other)).statusCode).toBe(403);
    expect((await put(resident, id, other, 'admin')).statusCode).toBe(200);
    expect(await members(resident, id)).toContain('Other:admin');
    expect((await drop(resident, id, other)).statusCode).toBe(204);
    expect((await drop(resident, id, other)).statusCode).toBe(204);
    expect((await read(other, id)).statusCode).toBe(404);
    expect((await put(resident, id, other)).statusCode).toBe(200);
    expect(await members(resident, id)).toContain('Other:member');
  });

  it('keep an administrator: the last one names another before leaving', async () => {
    const id = await channelOf(resident, contractor);

    expect(answer(await drop(resident, id, resident))).toEqual([409, 'CHAT_LAST_ADMINISTRATOR']);
    expect((await put(resident, id, contractor, 'admin')).statusCode).toBe(200);
    expect((await drop(resident, id, resident)).statusCode).toBe(204);
    expect((await read(resident, id)).statusCode).toBe(404);
  });

  it('keep an administrator who tries to step down alone', async () => {
    const id = await channelOf(resident, contractor);

    expect(answer(await put(resident, id, resident))).toEqual([409, 'CHAT_LAST_ADMINISTRATOR']);
  });

  it('of a direct message are not changed through the channel routes', async () => {
    const dm = idOf(
      await call(resident, 'POST', '/dms', { targetUserId: contractor.person.userId }),
    );

    expect((await put(resident, dm, client)).statusCode).toBe(404);
    expect((await drop(resident, dm, contractor)).statusCode).toBe(404);
    expect((await read(contractor, dm)).statusCode).toBe(200);
  });

  it('are each free to leave', async () => {
    const id = await channelOf(resident, contractor);

    expect((await drop(contractor, id, contractor)).statusCode).toBe(204);
    expect((await call(contractor, 'GET', '/conversations')).body).not.toContain(id);
  });

  it('of a channel with the client: a contractor administrator adds its own company only', async () => {
    const other = await signedIn('Stranger company', 'main_contractor');
    const id = await channelOf(resident, client, contractor);
    await put(resident, id, contractor, 'admin');

    expect(answer(await put(contractor, id, other))).toEqual([403, 'CHAT_PARTY_NOT_REACHABLE']);
  });
});

describe('writing in a channel', () => {
  it('tells the other members, without the words', async () => {
    const id = await channelOf(resident, client, contractor);
    expect((await post(contractor, id, 'pour at seven')).statusCode).toBe(201);

    await deliverChatNotices();

    for (const told of [resident, client]) {
      expect(await noticesOf(told, id)).toEqual([
        { type_key: 'chat.channel_message', class: 'activity' },
      ]);
    }
    expect(await noticesOf(contractor, id)).toEqual([]);
    const feed = await client.browser.request('GET', '/api/v1/me/notifications?language=en');
    expect(feed.body).toContain('Level 3 slab');
    expect(feed.body).not.toContain('pour at seven');
  });

  it('stops for a contractor once every consultant has left the client', async () => {
    const id = await channelOf(resident, client, contractor);
    await put(resident, id, client, 'admin');
    expect((await drop(resident, id, resident)).statusCode).toBe(204);

    expect(await readOnlyFor(contractor, id)).toBe(true);
    expect(await readOnlyFor(client, id)).toBe(false);
    expect(answer(await post(contractor, id, 'alone with them'))).toEqual([
      422,
      'CONVERSATION_READ_ONLY',
    ]);
    expect((await post(client, id, 'we are here')).statusCode).toBe(201);
    expect(await readOnlyFor(contractor, id)).toBe(false);
    expect((await post(contractor, id, 'answering')).statusCode).toBe(201);
  });
});
