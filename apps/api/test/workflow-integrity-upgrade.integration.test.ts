/**
 * The upgrade to the integrity rules, run as the migration role over a database that already holds
 * a row which fits no step. Row security is forced on these tables, so the owner sees no row unless
 * the migration lifts it, and a constraint validated then would pass over anything.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUnit,
  migrationUnit,
  type MigrationServer,
  startMigrationServer,
} from './support/migration-stepping.js';
import { only } from './support/workflow-harness.js';

const unit = migrationUnit('P-WFKEYS');

let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
});

afterAll(async () => {
  await server.stop();
});

/** A timer naming a step that does not exist, written past every check the database has. */
async function strayTimer(superuser: pg.Pool): Promise<string> {
  const id = randomUUID();
  const client = await superuser.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `insert into workflow_timer (id, tenant_id, project_id, instance_id, step_id, kind, level,
         fire_at, party_org_id, participant_id, record_type)
       values ($1, $2, $3, $4, $5, 'reminder', 0, now(), $6, $7, 'submittal')`,
      [id, ...Array.from({ length: 6 }, () => randomUUID())],
    );
    await client.query('set session_replication_role = origin');
  } finally {
    client.release();
  }
  return id;
}

describe('the upgrade to the integrity rules of the workflow tables', () => {
  it('stops at a row that fits no step, and its hint lists that row to the migration role', async () => {
    const { owner, superuser } = await server.database('stray', unit.stopBefore);
    const id = await strayTimer(superuser);

    const failure = await applyUnit(owner, unit).then(
      () => null,
      (error: unknown) => error as { code: string; hint: string },
    );
    expect(failure?.code).toBe('23503');

    // The hint is a sentence and then the statements to run.
    const script = failure?.hint.slice(failure.hint.indexOf('BEGIN;')) ?? '';
    const results = (await owner.query(script)) as unknown as pg.QueryResult<{ id: string }>[];
    expect(results.find((result) => result.command === 'SELECT')?.rows).toEqual([{ id }]);

    await superuser.query('delete from workflow_timer where id = $1', [id]);
    await applyUnit(owner, unit);
    const state = await superuser.query<{ validated: boolean; forced: boolean }>(
      `select (select bool_and(convalidated) from pg_constraint where conname like '%\\_step\\_fk') as validated,
              (select bool_and(relforcerowsecurity) from pg_class
                where (relname like '%workflow\\_%' or relname = 'con_work_item')
                  and relkind = 'r' and relrowsecurity) as forced`,
    );
    expect(only(state.rows)).toEqual({ validated: true, forced: true });
  });
});
