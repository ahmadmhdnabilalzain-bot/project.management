/**
 * A channel keeps an administrator who can act, and its last person may always leave it
 * (ADR-0005 Amendment 10, slice M21-2a).
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  channel,
  outcome,
  run,
  startChatWorld,
  stopChatWorld,
  who,
} from './support/chat-world.js';

beforeAll(startChatWorld, 120_000);
afterAll(stopChatWorld);

const LAST = 'chat_member_last_admin';

const leave = (name: string, conversation: string) =>
  as(name, (tx) =>
    tx.execute(sql`update chat_member set left_at = now()
      where conversation_id = ${conversation} and user_id = ${who(name).userId}`),
  );
const makeAdmin = (by: string, conversation: string, member: string) =>
  as(by, (tx) =>
    tx.execute(sql`update chat_member set role = 'admin'
      where conversation_id = ${conversation} and user_id = ${who(member).userId}`),
  );
const stateOf = async (conversation: string): Promise<unknown> =>
  (await run(`select state from chat_conversation where id = $1`, [conversation])).rows[0];

describe('the last administrator who can act', () => {
  it.each([
    [
      'whose company is suspended',
      `update participants set status = 'suspended' where id = $1`,
      `update participants set status = 'active' where id = $1`,
    ],
    [
      'whose seat was removed',
      `update project_members set deleted_at = now() where participant_id = $1`,
      `update project_members set deleted_at = null where participant_id = $1`,
    ],
  ])('does not count an administrator %s', async (_name, change, undo) => {
    const id = await channel('lead_consultant', ['main_contractor', 'contractor_two']);
    await makeAdmin('lead_consultant', id, 'main_contractor');
    const { participantId } = who('main_contractor');
    await run(change, [participantId]);
    try {
      expect(await outcome(leave('lead_consultant', id))).toBe(LAST);
    } finally {
      await run(undo, [participantId]);
    }
    expect(await outcome(leave('lead_consultant', id))).toBe('done');
  });
});

describe('the only person left in a channel', () => {
  it('leaves it although they administer it, and the channel closes', async () => {
    const id = await channel('lead_consultant', ['main_contractor']);
    await leave('main_contractor', id);
    expect(await stateOf(id)).toEqual({ state: 'open' });

    expect(await outcome(leave('lead_consultant', id))).toBe('done');

    expect(await stateOf(id)).toEqual({ state: 'archived' });
  });

  it('is still not demoted', async () => {
    const id = await channel('lead_consultant');

    const demote = as('lead_consultant', (tx) =>
      tx.execute(sql`update chat_member set role = 'member'
        where conversation_id = ${id} and user_id = ${who('lead_consultant').userId}`),
    );

    expect(await outcome(demote)).toBe(LAST);
  });
});
