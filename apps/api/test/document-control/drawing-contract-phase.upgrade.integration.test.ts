/**
 * The upgrade to contract revisions, run as the migration role over drawings that are already there.
 * Row security is forced, so the owner sees no row unless the migration lifts it.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUnit,
  migrationUnit,
  type MigrationServer,
  startMigrationServer,
} from '../support/migration-stepping.js';

const unit = migrationUnit('P-IFC');

let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
});

afterAll(async () => {
  await server.stop();
});

/** A drawing as an earlier release stored it, past the checks of who may write it. */
async function oldDrawing(superuser: pg.Pool, drawingType: string): Promise<string> {
  const id = randomUUID();
  const client = await superuser.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en,
         discipline_code, drawing_type)
       values ($1, $2, $3, $4, $5, 'Plan', 'ARC', $6)`,
      [id, randomUUID(), randomUUID(), randomUUID(), `DWG-${id}`, drawingType],
    );
    await client.query('set session_replication_role = origin');
  } finally {
    client.release();
  }
  return id;
}

describe('the upgrade to contract revisions', () => {
  it('puts existing IFC drawings in the contract phase, and no other', async () => {
    const { owner, superuser } = await server.database('phase', unit.stopBefore);
    const ifc = await oldDrawing(superuser, 'ifc');
    const design = await oldDrawing(superuser, 'detailed_design');

    await applyUnit(owner, unit);

    const { rows } = await superuser.query<{ id: string; revision_phase: string }>(
      'select id, revision_phase from drawings',
    );
    expect(Object.fromEntries(rows.map((row) => [row.id, row.revision_phase]))).toEqual({
      [ifc]: 'contract',
      [design]: 'preliminary',
    });
    const forced = await superuser.query<{ relforcerowsecurity: boolean }>(
      `select relforcerowsecurity from pg_class where relname = 'drawings'`,
    );
    expect(forced.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
