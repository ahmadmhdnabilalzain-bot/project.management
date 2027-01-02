/** M21-3a on a database that already has direct messages: their companies keep what they read. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUnit,
  migrations,
  migrationUnit,
  type MigrationServer,
  startMigrationServer,
} from './support/migration-stepping.js';
import { seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();

let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
});
afterAll(() => server.stop());

describe('the direct messages written before channels', () => {
  it('keep for each company what it read, also for one whose seat had ended', async () => {
    const earlier = migrationUnit('M21-2a');
    const channels = migrationUnit('M21-3a');
    const { owner, superuser } = await server.database('chat_backfill', channels.stopBefore);
    // Not numbered yet: the migration it follows is not among those applied.
    if (earlier.stopBefore === migrations.length) await applyUnit(owner, earlier);
    const run = (text: string, values: unknown[] = []) => superuser.query(text, values);
    await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
    await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
      PROJECT,
      TENANT,
    ]);
    const people = seatsOn(run, TENANT);
    const here = await people.seat(PROJECT);
    const gone = await people.seat(PROJECT);
    const conversation = randomUUID();
    const pair = [here, gone]
      .map((one) => `${one.userId}:${one.participantId}`)
      .sort()
      .join('|');
    const client = await superuser.connect();
    try {
      // Rows as they stood; the guards of a live request are not what is tested here.
      await client.query(`set session_replication_role = replica`);
      await client.query(
        `insert into chat_conversation
           (id, tenant_id, project_id, kind, dm_key, created_by, created_by_participant_id,
            next_seq, next_chain_no)
         values ($1, $2, $3, 'dm', $4, $5, $6, 5, 7)`,
        [conversation, TENANT, PROJECT, pair, here.userId, here.participantId],
      );
      for (const one of [here, gone]) {
        await client.query(
          `insert into chat_member
             (tenant_id, project_id, conversation_id, user_id, participant_id, added_by)
           values ($1, $2, $3, $4, $5, $6)`,
          [TENANT, PROJECT, conversation, one.userId, one.participantId, here.userId],
        );
      }
    } finally {
      await client.query(`set session_replication_role = origin`);
      client.release();
    }
    /** Messages by number, as rows that already stand in the table. */
    const write = async (from: number, to: number): Promise<void> => {
      const writer = await superuser.connect();
      try {
        await writer.query('set session_replication_role = replica');
        for (let seq = from; seq <= to; seq += 1) {
          await writer.query(
            `insert into chat_message
               (id, tenant_id, project_id, conversation_id, seq, chain_no, chain_mac, body_mac,
                sender_user_id, sender_participant_id, client_msg_id, change_no, state_mac,
                mac_key_id, created_at)
             values ($1, $2, $3, $4, $5, $5, 'x', 'x', $6, $7, $8, $5, 'x', $9, now())`,
            [
              randomUUID(),
              TENANT,
              PROJECT,
              conversation,
              seq,
              here.userId,
              here.participantId,
              randomUUID(),
              randomUUID(),
            ],
          );
        }
      } finally {
        await writer.query('set session_replication_role = origin');
        writer.release();
      }
    };
    // Messages 1 to 4 stand before the migration, as on an installation in use.
    await write(1, 4);
    await run(`update project_members set deleted_at = now() where user_id = $1`, [gone.userId]);

    await applyUnit(owner, channels);

    const windows = async (participantId: string): Promise<unknown[]> =>
      (
        await run(
          `select from_seq::int, from_chain_no::int, to_seq::int, to_chain_no::int
             from chat_company_window where participant_id = $1 order by from_at`,
          [participantId],
        )
      ).rows as unknown[];
    const whole = { from_seq: 1, from_chain_no: 1 };
    const closed = { ...whole, to_seq: 5, to_chain_no: 7 };
    expect(await windows(here.participantId)).toEqual([
      { ...whole, to_seq: null, to_chain_no: null },
    ]);
    expect(await windows(gone.participantId)).toEqual([closed]);

    // Written after one seat had ended.
    await write(5, 6);
    await run(`update chat_conversation set next_seq = 7, next_chain_no = 9 where id = $1`, [
      conversation,
    ]);
    /** The messages the history policy of `chat_message` lets the company see. */
    const shownTo = async (participantId: string): Promise<number[]> => {
      const reader = await superuser.connect();
      try {
        await reader.query('begin');
        await reader.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
                  set_config('app.participant_id', $3, true)`,
          [TENANT, PROJECT, participantId],
        );
        const { rows } = await reader.query<{ seq: number }>(
          `select seq::int from chat_message
            where conversation_id = $1 and chat_seq_shown(conversation_id, seq) order by seq`,
          [conversation],
        );
        return rows.map((row) => row.seq);
      } finally {
        await reader.query('rollback');
        reader.release();
      }
    };
    expect(await shownTo(gone.participantId)).toEqual([1, 2, 3, 4]);

    // Seated again through the same appointment: what it had is still there, and it reads on.
    await run(
      `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
       values ($1, $2, $3, $4, $5)`,
      [randomUUID(), TENANT, PROJECT, gone.userId, gone.participantId],
    );
    expect(await windows(gone.participantId)).toEqual([
      closed,
      { from_seq: 7, from_chain_no: 9, to_seq: null, to_chain_no: null },
    ]);
    await write(7, 7);
    expect(await shownTo(gone.participantId)).toEqual([1, 2, 3, 4, 7]);
    const forced = await run(
      `select relname from pg_class
        where relname in ('chat_member', 'chat_conversation', 'project_members',
                          'chat_company_window') and not relforcerowsecurity`,
    );
    expect(forced.rows).toEqual([]);
  });
});
