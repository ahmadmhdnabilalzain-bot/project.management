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
  it('give each company that is there the whole of them, and no other company', async () => {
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
           (id, tenant_id, project_id, kind, dm_key, created_by, created_by_participant_id)
         values ($1, $2, $3, 'dm', $4, $5, $6)`,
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
    await run(`update project_members set deleted_at = now() where user_id = $1`, [gone.userId]);

    await applyUnit(owner, channels);

    const { rows } = await run(
      `select participant_id, from_seq::int, from_chain_no::int, to_seq from chat_company_window`,
    );
    expect(rows).toEqual([
      { participant_id: here.participantId, from_seq: 1, from_chain_no: 1, to_seq: null },
    ]);
    const forced = await run(
      `select relname from pg_class
        where relname in ('chat_member', 'chat_conversation', 'project_members',
                          'chat_company_window') and not relforcerowsecurity`,
    );
    expect(forced.rows).toEqual([]);
  });
});
