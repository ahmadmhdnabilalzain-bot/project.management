/**
 * Who is told of a message on a record's thread, through the route that writes it and the worker's
 * own planner: whoever raised the record and whoever wrote in that thread, and only while they see
 * the record. Never a word of the message.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { call, client, consultant, contractor, run } from './support/chat-session.js';
import { deliverChatNotices, noticesOf } from './support/chat-notices.js';
import {
  colleagueOf,
  ELSEWHERE,
  engineer,
  limitTo,
  post,
  raised,
  startBlockerThreads,
  stopBlockerThreads,
} from './support/blocker-threads.js';

beforeAll(startBlockerThreads);
afterAll(stopBlockerThreads);

const TOLD = [{ type_key: 'chat.record_message', class: 'activity' }];
const feedOf = async (who: typeof client) =>
  (await who.browser.request('GET', '/api/v1/me/notifications?language=en')).body;

describe('a message on a record', () => {
  it('tells whoever raised the record, without its words, and not its own writer', async () => {
    const id = await raised();
    expect((await post(consultant, id, 'shared', 'words that stay here')).statusCode).toBe(201);

    await deliverChatNotices();

    expect(await noticesOf(contractor, id)).toEqual(TOLD);
    expect(await noticesOf(consultant, id)).toEqual([]);
    expect(await noticesOf(client, id)).toEqual([]);
    expect(await feedOf(contractor)).toContain('A new message on a record you follow');
    expect(await feedOf(contractor)).not.toContain('words that stay');
    const stored = await run(`select payload from outbox_event where event_type like 'chat.%'`);
    expect(JSON.stringify(stored.rows)).not.toContain('words that stay');
  });

  it('tells those who wrote in the thread before', async () => {
    const id = await raised();
    await post(client, id, 'shared', 'first');
    await post(consultant, id, 'shared', 'second');

    await deliverChatNotices();

    // One for the other's message: the client wrote first and hears of the consultant's.
    expect(await noticesOf(client, id)).toEqual(TOLD);
    expect(await noticesOf(consultant, id)).toEqual([]);
  });

  it('tells a colleague of what was written in their own internal thread', async () => {
    const id = await raised();
    const colleague = await colleagueOf(consultant, 'Second engineer');
    await post(colleague, id, 'internal', 'first');
    await post(consultant, id, 'internal', 'second');

    await deliverChatNotices();

    expect(await noticesOf(colleague, id)).toEqual(TOLD);
  });

  it('tells nobody of another company of what an internal thread holds', async () => {
    const id = await raised();
    await post(contractor, id, 'shared', 'open');
    await post(consultant, id, 'internal', 'our own');

    await deliverChatNotices();

    // The contractor raised the record and wrote on it: neither opens the consultant's thread.
    expect(await noticesOf(contractor, id)).toEqual([]);
  });

  it('tells a writer nothing once the record is no longer theirs to see', async () => {
    const id = await raised();
    const leaver = await engineer('Moved on');
    await post(leaver, id, 'shared', 'while I saw it');
    await limitTo(leaver, [ELSEWHERE]);
    expect((await call(leaver, 'GET', `/records/blocker/${id}/threads`)).statusCode).toBe(404);

    await post(consultant, id, 'shared', 'after');
    await deliverChatNotices();

    expect(await noticesOf(leaver, id)).toEqual([]);
  });
});
