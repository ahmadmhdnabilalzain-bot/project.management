/** Who is told of a message, through the route that writes it and the worker's own planner. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  client,
  consultant,
  contractor,
  conversationOf,
  people,
  post,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
} from './support/chat-session.js';
import { deliverChatNotices, noticesOf } from './support/chat-notices.js';

beforeAll(startChatSession);
afterAll(stopChatSession);

const feedOf = async (who: Signed) =>
  (await who.browser.request('GET', '/api/v1/me/notifications?language=en')).body;

describe('a direct message', () => {
  it('tells the other person, without its words, and tells nobody else', async () => {
    const id = await conversationOf(consultant, client);
    expect((await post(consultant, id, 'the words stay in the conversation')).statusCode).toBe(201);

    await deliverChatNotices();

    expect(await noticesOf(client, id)).toEqual([{ type_key: 'chat.dm', class: 'activity' }]);
    expect(await noticesOf(consultant, id)).toEqual([]);
    expect(await noticesOf(contractor, id)).toEqual([]);
    const feed = await feedOf(client);
    expect(feed).toContain('You have a new message');
    expect(feed).toContain('Consultant');
    expect(feed).not.toContain('the words stay');
    const stored = await run(`select payload from outbox_event where event_type like 'chat.%'`);
    expect(JSON.stringify(stored.rows)).not.toContain('the words stay');
  });

  it('tells nobody who has muted the conversation', async () => {
    const writer = await signedIn('Muted writer', 'lead_consultant');
    const id = await conversationOf(writer, contractor);
    await run(
      `update chat_member set muted_until = now() + interval '1 day'
        where conversation_id = $1 and user_id = $2`,
      [id, contractor.person.userId],
    );
    await post(writer, id, 'quiet');

    await deliverChatNotices();

    expect(await noticesOf(contractor, id)).toEqual([]);
  });

  it('is no longer shown to somebody who has left the project', async () => {
    const writer = await signedIn('Second writer', 'lead_consultant');
    const leaver = await signedIn('Leaver two', 'main_contractor');
    const id = await conversationOf(writer, leaver);
    await post(writer, id, 'before leaving');
    await deliverChatNotices();
    expect(await feedOf(leaver)).toContain('Second writer');

    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      leaver.person.userId,
    ]);
    await people.secondCompany(leaver.person, PROJECT);

    expect(await feedOf(leaver)).not.toContain('Second writer');
  });
});
