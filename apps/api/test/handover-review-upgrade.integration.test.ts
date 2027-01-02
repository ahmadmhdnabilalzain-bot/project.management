/**
 * The upgrade to the review of close-out items, run as the migration role over a database that
 * already holds a submitted round: that round never had a review, and nothing could decide it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUnit,
  migrationUnit,
  type MigrationServer,
  startMigrationServer,
} from './support/migration-stepping.js';

const unit = migrationUnit('M15-2a');
let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
}, 180_000);

afterAll(async () => {
  await server.stop();
});

describe('the upgrade of a database that holds a submitted round', () => {
  it('goes through, gives the item back to its provider and keeps the round', async () => {
    const { owner, superuser } = await server.database('submitted', unit.stopBefore);
    const [item, round, tenant, project, company, person] = Array.from({ length: 6 }, () =>
      randomUUID(),
    );
    const client = await superuser.connect();
    try {
      // Only the two rows the upgrade reads: their parents are not what is tested.
      await client.query('set session_replication_role = replica');
      await client.query(
        `insert into closeout_item (id, tenant_id, project_id, ref, category, title_en,
           owner_org_id, status, current_round_no, created_by, updated_by)
         values ($1, $2, $3, 'CLO-1', 'other', 'Manual', $4, 'in_review', 1, $5, $5)`,
        [item, tenant, project, company, person],
      );
      await client.query(
        `insert into closeout_item_round (id, tenant_id, project_id, item_id, round_no,
           submitted_by, submitted_org_id, submitted_at, price_free_declared, manifest_sha256)
         values ($1, $2, $3, $4, 1, $5, $6, now(), true, repeat('a', 64))`,
        [round, tenant, project, item, person, company],
      );
    } finally {
      await client.query('set session_replication_role = origin');
      client.release();
    }

    await applyUnit(owner, unit);

    const after = await superuser.query<{ status: string; outcome: string; forced: boolean }>(
      `select i.status, r.outcome,
              (select bool_and(relforcerowsecurity) from pg_class
                where relname in ('closeout_item', 'closeout_item_round')) as forced
         from closeout_item i join closeout_item_round r on r.item_id = i.id
        where i.id = $1`,
      [item],
    );
    expect(after.rows).toEqual([{ status: 'draft', outcome: 'withdrawn', forced: true }]);
  }, 180_000);
});
