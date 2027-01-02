/** Amounts in messages: refused where a contractor and the client side or a consultant read (L-062). */
import { Browser } from './support/auth-session-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  app,
  call,
  client,
  consultant,
  contractor,
  conversationOf,
  idOf,
  people,
  post,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
} from './support/chat-session.js';

const AMOUNT = 'The extra work is AED 12,500.';

/** A consultant whose role may open channels. */
let resident: Signed;

beforeAll(async () => {
  await startChatSession();
  resident = await signedIn('Resident', 'lead_consultant', undefined, 'resident_engineer');
});
afterAll(stopChatSession);

const answer = (response: { statusCode: number; json(): unknown }) => [
  response.statusCode,
  (response.json() as { code?: string }).code,
];
const REFUSED = [422, 'MONEY_IN_TEXT'];
const SENT = [201, undefined];

const channelOf = async (who: Signed, ...others: Signed[]): Promise<string> => {
  const response = await call(who, 'POST', '/channels', {
    title: 'Level 3 slab',
    memberIds: others.map((one) => one.person.userId),
  });
  expect(response.statusCode, response.body).toBe(201);
  return idOf(response);
};

/** A second person of the same company. */
const colleagueOf = async (of: Signed): Promise<Signed> => {
  const person = await people.colleague(PROJECT, of.person);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
};

describe('a direct message', () => {
  it.each([
    ['the contractor writes to the client', () => [client, contractor], () => contractor],
    ['the client writes to the contractor', () => [client, contractor], () => client],
    ['the consultant writes to the contractor', () => [consultant, contractor], () => consultant],
  ])('takes no amount when %s', async (_case, pair, writer) => {
    const [a, b] = pair() as [Signed, Signed];
    const conversation = await conversationOf(a, b);

    expect(answer(await post(writer(), conversation, AMOUNT))).toEqual(REFUSED);
    expect(answer(await post(writer(), conversation, 'The slab is ready.'))).toEqual(SENT);
  });

  it('takes an amount between the client and its consultant', async () => {
    const conversation = await conversationOf(client, consultant);

    expect(answer(await post(consultant, conversation, AMOUNT))).toEqual(SENT);
  });

  it('takes an amount inside one company', async () => {
    const colleague = await colleagueOf(contractor);
    const conversation = await conversationOf(contractor, colleague);

    expect(answer(await post(contractor, conversation, AMOUNT))).toEqual(SENT);
  });
});

describe('a channel', () => {
  it('takes an amount until somebody who may not read it is there, and again once they are gone', async () => {
    const colleague = await colleagueOf(resident);
    const channel = await channelOf(resident, colleague);
    const first = await post(resident, channel, AMOUNT);
    expect(answer(first)).toEqual(SENT);

    const add = await call(
      resident,
      'PUT',
      `/channels/${channel}/members/${contractor.person.userId}`,
      { role: 'member' },
    );
    expect(add.statusCode, add.body).toBe(200);
    expect(answer(await post(resident, channel, AMOUNT))).toEqual(REFUSED);
    expect(answer(await post(contractor, channel, AMOUNT))).toEqual(REFUSED);

    // An edit is read by whoever is there now, as a new message is.
    const edit = await call(
      resident,
      'PATCH',
      `/messages/${idOf(first)}`,
      { body: 'Now AED 13,000.' },
      { 'if-match': '"1"' },
    );
    expect(answer(edit)).toEqual(REFUSED);

    // A suspended company goes on reading.
    await run(`update participants set status = 'suspended', updated_at = now() where id = $1`, [
      contractor.person.participantId,
    ]);
    expect(answer(await post(resident, channel, AMOUNT))).toEqual(REFUSED);
    await run(`update participants set status = 'active', updated_at = now() where id = $1`, [
      contractor.person.participantId,
    ]);

    const drop = await call(
      resident,
      'DELETE',
      `/channels/${channel}/members/${contractor.person.userId}`,
    );
    expect(drop.statusCode, drop.body).toBe(204);
    expect(answer(await post(resident, channel, AMOUNT))).toEqual(SENT);
  });
});

const memberUrl = (channel: string, who: Signed) =>
  `/channels/${channel}/members/${who.person.userId}`;
const add = (channel: string, who: Signed) =>
  call(resident, 'PUT', memberUrl(channel, who), { role: 'member' });

describe('a company that left and comes back', () => {
  it('finds no amount that was edited into what it had read', async () => {
    const colleague = await colleagueOf(resident);
    const channel = await channelOf(resident, colleague, contractor);
    const sent = await post(resident, channel, 'The extra work is agreed.');
    expect(answer(sent)).toEqual(SENT);
    const drop = await call(resident, 'DELETE', memberUrl(channel, contractor));
    expect(drop.statusCode, drop.body).toBe(204);
    // A new message is not theirs to read, so it may name the amount.
    expect(answer(await post(resident, channel, AMOUNT))).toEqual(SENT);

    const edit = await call(
      resident,
      'PATCH',
      `/messages/${idOf(sent)}`,
      { body: AMOUNT },
      { 'if-match': '"1"' },
    );

    expect(answer(edit)).toEqual(REFUSED);
    expect((await add(channel, contractor)).statusCode).toBe(200);
    expect(
      (await call(contractor, 'GET', `/conversations/${channel}/messages`)).body,
    ).not.toContain('12,500');
  });
});

describe('the title of a channel', () => {
  const titled = (others: Signed[], title: string) =>
    call(resident, 'POST', '/channels', {
      title,
      memberIds: others.map((one) => one.person.userId),
    });

  it('takes no amount where a contractor and a consultant read it', async () => {
    const refused = await titled([contractor], 'Variation AED 12,500');

    expect(answer(refused)).toEqual(REFUSED);
    expect((await call(resident, 'GET', '/conversations')).body).not.toContain('12,500');
  });

  it('keeps out whoever may not read the amount it names', async () => {
    const colleague = await colleagueOf(resident);
    const created = await titled([colleague], 'Variation AED 12,500');
    expect(created.statusCode, created.body).toBe(201);
    const channel = idOf(created);

    expect(answer(await add(channel, contractor))).toEqual(REFUSED);

    const members = await call(resident, 'GET', `/conversations/${channel}/members`);
    expect(members.json<{ items: unknown[] }>().items).toHaveLength(2);
    expect((await call(contractor, 'GET', `/conversations/${channel}`)).statusCode).toBe(404);
  });
});
