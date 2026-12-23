/**
 * The slot migration on a table that already has meetings: every row gets its date as its slot,
 * no version moves, and row security is forced again.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUnit,
  migrationUnit,
  startMigrationServer,
  type MigrationServer,
} from './support/migration-stepping.js';

let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
}, 180_000);

afterAll(async () => {
  await server.stop();
});

describe('the meeting-slot migration', () => {
  it('fills_the_slot_of_existing_meetings_without_moving_their_version', async () => {
    const unit = migrationUnit('P-MEETSLOT');
    const { owner, superuser } = await server.database('meeting_slots', unit.stopBefore);
    const client = await superuser.connect();
    try {
      await client.query('set session_replication_role = replica');
      for (const [at, date] of ['2026-01-07', '2026-01-15'].entries()) {
        await client.query(
          `insert into meetings (id, tenant_id, project_id, owner_org_id, series_id, sequence_no,
             ref, occurrence_date, scheduled_at, row_version, created_by, updated_by)
           values ($1, $2, $2, $2, $2, $3, $4, $5, now(), 3, $2, $2)`,
          [randomUUID(), '00000000-0000-4000-8000-000000000001', at + 1, `R${at}`, date],
        );
      }
      await client.query('set session_replication_role = origin');
    } finally {
      client.release();
    }

    await applyUnit(owner, unit);

    const rows = await superuser.query(
      `select slot_date::text as slot, row_version from meetings order by sequence_no`,
    );
    expect(rows.rows).toEqual([
      { slot: '2026-01-07', row_version: 3 },
      { slot: '2026-01-15', row_version: 3 },
    ]);
    const table = await superuser.query(
      `select relforcerowsecurity from pg_class where oid = 'public.meetings'::regclass`,
    );
    expect(table.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
