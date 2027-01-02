/** What the chat screens rely on the server to say (M21-4b), as people who really sign in. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  client,
  consultant,
  contractor,
  idOf,
  outsider,
  people,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
} from './support/chat-session.js';
import { Browser } from './support/auth-session-harness.js';
import { app } from './support/chat-session.js';

interface Conversation {
  readonly id: string;
  readonly readOnly: boolean;
}
interface Members {
  readonly items: readonly { name: string; mayRemove: boolean }[];
  readonly addable: readonly { name: string; userId: string }[];
  readonly ownCompanyOnly: boolean;
}

let resident: Signed;
/** A second person of the contractor's company. */
let foreman: Signed;
let rival: Signed;

beforeAll(async () => {
  await startChatSession();
  resident = await signedIn('Resident', 'lead_consultant', undefined, 'resident_engineer');
  rival = await signedIn('Rival', 'main_contractor');
  const person = await people.colleague(PROJECT, contractor.person);
  await run(`update users set display_name = 'Foreman' where id = $1`, [person.userId]);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  foreman = { person, browser };
});
afterAll(stopChatSession);

const answer = (response: { statusCode: number; json(): unknown }) => [
  response.statusCode,
  (response.json() as { code?: string }).code,
];
const one = (who: Signed, id: string) => call(who, 'GET', `/conversations/${id}`);
const membersOf = async (who: Signed, channel: string) =>
  (await call(who, 'GET', `/conversations/${channel}/members`)).json<Members>();
const put = (who: Signed, channel: string, member: Signed, role = 'member') =>
  call(who, 'PUT', `/channels/${channel}/members/${member.person.userId}`, { role });
const drop = (who: Signed, channel: string, member: Signed) =>
  call(who, 'DELETE', `/channels/${channel}/members/${member.person.userId}`);

const channelOf = async (who: Signed, ...others: Signed[]): Promise<string> => {
  const response = await call(who, 'POST', '/channels', {
    title: 'Level 3 slab',
    memberIds: others.map((other) => other.person.userId),
  });
  expect(response.statusCode, response.body).toBe(201);
  return idOf(response);
};

describe('one conversation by its id', () => {
  it('is given to each party in it, and is not there for anybody else', async () => {
    const channel = await channelOf(resident, client, contractor);

    for (const member of [resident, client, contractor]) {
      const response = await one(member, channel);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json<Conversation>().id).toBe(channel);
    }
    for (const other of [consultant, rival, outsider]) {
      expect((await one(other, channel)).statusCode).toBe(404);
    }
  });
});

describe("a channel with the client side, for a contractor's administrator", () => {
  it('offers only their own people, and says why another is refused', async () => {
    const channel = await channelOf(resident, client, contractor);
    expect((await put(resident, channel, contractor, 'admin')).statusCode).toBe(200);

    const seen = await membersOf(contractor, channel);

    expect(seen.ownCompanyOnly).toBe(true);
    expect(seen.addable.map((person) => person.name)).toEqual(['Foreman']);
    expect(seen.items.filter((member) => member.mayRemove)).toEqual([]);
    expect(answer(await put(contractor, channel, rival))).toEqual([403, 'CHAT_OWN_COMPANY_ONLY']);
    expect(answer(await drop(contractor, channel, resident))).toEqual([
      403,
      'CHAT_OWN_COMPANY_ONLY',
    ]);
    expect((await put(contractor, channel, foreman)).statusCode).toBe(200);
    expect(
      (await membersOf(contractor, channel)).items.filter((m) => m.mayRemove).map((m) => m.name),
    ).toEqual(['Foreman']);
  });

  it('lets a consultant administrator reach everybody', async () => {
    const channel = await channelOf(resident, client, contractor);

    const seen = await membersOf(resident, channel);

    expect(seen.ownCompanyOnly).toBe(false);
    expect(seen.addable.map((person) => person.name)).toContain('Rival');
    expect(seen.items.filter((member) => member.mayRemove).map((member) => member.name)).toEqual([
      'Client',
      'Contractor',
    ]);
  });

  it('offers nothing to a member who does not administer it', async () => {
    const channel = await channelOf(resident, client, contractor);

    const seen = await membersOf(client, channel);

    expect(seen.addable).toEqual([]);
    expect(seen.items.filter((member) => member.mayRemove)).toEqual([]);
  });
});

describe('a person whose own company is suspended', () => {
  it('reads their conversations as read only', async () => {
    const paused = await signedIn('Paused', 'main_contractor');
    const channel = await channelOf(resident, paused);
    await run(`update participants set status = 'suspended', updated_at = now() where id = $1`, [
      paused.person.participantId,
    ]);

    const response = await one(paused, channel);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Conversation>().readOnly).toBe(true);
  });
});
