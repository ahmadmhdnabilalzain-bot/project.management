/**
 * Who still writes in a channel with the client once every consultant has left it (ADR-0005
 * Amendment 10, slice M21-2a): the database refuses a contractor until the client side writes or a
 * consultant is back.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  channel,
  insertMember,
  outcome,
  PROJECT,
  run,
  startChatWorld,
  stopChatWorld,
  TENANT,
  who,
} from './support/chat-world.js';

const KEY = randomUUID();
const SILENT = 'chat_channel_no_consultant';
let seq = 0;

beforeAll(async () => {
  await startChatWorld();
  await run(
    `insert into chat_mac_key (tenant_id, id, wrapping_key_id, wrapped_key) values ($1, $2, 'k', 'x')`,
    [TENANT, KEY],
  );
}, 120_000);
afterAll(stopChatWorld);

/** A new message of `by`: the row and its first text, as the ledger writes them. */
const write = (by: string, conversation: string): Promise<string> => {
  const id = randomUUID();
  seq += 1;
  return outcome(
    as(by, async (tx) => {
      await tx.execute(sql`insert into chat_message
        (id, tenant_id, project_id, conversation_id, seq, chain_no, chain_mac, body_mac,
         sender_user_id, sender_participant_id, client_msg_id, created_at, change_no, state_mac,
         mac_key_id)
        values (${id}, ${TENANT}, ${PROJECT}, ${conversation}, ${seq}, ${seq}, 'c', 'b',
          ${who(by).userId}, ${who(by).participantId}, ${randomUUID()}, now(), ${seq}, 's', ${KEY})`);
      await tx.execute(sql`insert into chat_message_revision
        (tenant_id, project_id, conversation_id, message_id, rev_no, body, chain_no, chain_mac,
         body_mac, created_at)
        values (${TENANT}, ${PROJECT}, ${conversation}, ${id}, 0, 'text', ${seq}, 'c', 'b', now())`);
    }),
  );
};

const leave = (name: string, conversation: string) =>
  as(name, (tx) =>
    tx.execute(sql`update chat_member set left_at = now()
      where conversation_id = ${conversation} and user_id = ${who(name).userId}`),
  );

/** A consultant's channel with the client and a contractor, where a second administrator stays. */
async function channelOfThree(): Promise<string> {
  const id = await channel('lead_consultant', ['developer']);
  await as('lead_consultant', (tx) =>
    insertMember(tx, 'lead_consultant', id, 'main_contractor', { role: 'admin' }),
  );
  return id;
}

describe('a channel with the client that every consultant has left', () => {
  it('stops the contractor until the client side writes', async () => {
    const id = await channelOfThree();
    expect(await write('main_contractor', id)).toBe('done');
    await write('developer', id);
    await leave('lead_consultant', id);

    expect(await write('main_contractor', id)).toBe(SILENT);
    expect(await write('developer', id)).toBe('done');
    expect(await write('main_contractor', id)).toBe('done');
  });

  it('stops the contractor until a consultant is back', async () => {
    const id = await channel('lead_consultant', ['developer']);
    await as('lead_consultant', (tx) =>
      insertMember(tx, 'lead_consultant', id, 'pmc', { role: 'admin' }),
    );
    await as('lead_consultant', (tx) => insertMember(tx, 'lead_consultant', id, 'main_contractor'));
    await leave('lead_consultant', id);
    await as('pmc', (tx) =>
      tx.execute(sql`update chat_member set role = 'admin' where conversation_id = ${id}
        and user_id = ${who('developer').userId}`),
    );
    await leave('pmc', id);
    expect(await write('main_contractor', id)).toBe(SILENT);

    await as('developer', (tx) =>
      tx.execute(sql`update chat_member set left_at = null where conversation_id = ${id}
        and user_id = ${who('pmc').userId}`),
    );

    expect(await write('main_contractor', id)).toBe('done');
  });

  it.each([
    [
      'whose company is suspended',
      `update participants set status = 'suspended', updated_at = now() where id = $1`,
      `update participants set status = 'active' where id = $1`,
    ],
    [
      'whose seat was removed',
      `update project_members set deleted_at = now() where participant_id = $1`,
      `update project_members set deleted_at = null where participant_id = $1`,
    ],
  ])('counts no consultant %s', async (_name, change, undo) => {
    const id = await channelOfThree();
    const { participantId } = who('lead_consultant');
    await run(change, [participantId]);
    try {
      expect(await write('main_contractor', id)).toBe(SILENT);
      expect(await write('developer', id)).toBe('done');
      expect(await write('main_contractor', id)).toBe('done');
    } finally {
      await run(undo, [participantId]);
    }
  });

  it('dates a suspension from itself, not from an older seat that was removed', async () => {
    const id = await channelOfThree();
    const { participantId, userId } = who('lead_consultant');
    const seat = randomUUID();
    await run(`update project_members set deleted_at = now() where user_id = $1`, [userId]);
    await run(
      `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
       values ($1, $2, $3, $4, $5)`,
      [seat, TENANT, PROJECT, userId, participantId],
    );
    try {
      await write('developer', id);
      await run(`update participants set status = 'suspended', updated_at = now() where id = $1`, [
        participantId,
      ]);

      expect(await write('main_contractor', id)).toBe(SILENT);
    } finally {
      await run(`update participants set status = 'active' where id = $1`, [participantId]);
      await run(`delete from project_members where id = $1`, [seat]);
      await run(`update project_members set deleted_at = null where user_id = $1`, [userId]);
    }
  });

  it('leaves a channel that never had a consultant, or has no client, as it was', async () => {
    const withClient = await channel('developer', ['main_contractor']);
    const without = await channel('lead_consultant', ['main_contractor', 'contractor_two']);
    await as('lead_consultant', (tx) =>
      tx.execute(sql`update chat_member set role = 'admin' where conversation_id = ${without}
        and user_id = ${who('main_contractor').userId}`),
    );
    await leave('lead_consultant', without);

    expect(await write('main_contractor', withClient)).toBe('done');
    expect(await write('main_contractor', without)).toBe('done');
  });
});
