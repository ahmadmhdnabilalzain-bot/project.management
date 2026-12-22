/**
 * P-CON refuses a database whose provisional `contract_party` table was filled by hand. The table is
 * under FORCE ROW LEVEL SECURITY, so the guard has to lift it to see the rows at all.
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
});

afterAll(async () => {
  await server.stop();
});

describe('the P-CON abort guard', () => {
  it('stops at a contract_party row, with its own message and FORCE left on', async () => {
    const unit = migrationUnit('P-CON');
    const { owner, superuser } = await server.database('con_guard', unit.stopBefore);
    const [tenant, project] = [randomUUID(), randomUUID()];
    await superuser.query(`insert into tenants (id, name) values ($1, 'T')`, [tenant]);
    await superuser.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'P')`, [
      project,
      tenant,
    ]);
    await superuser.query(
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id)
       values ($1, $2, $3, $4)`,
      [tenant, project, randomUUID(), randomUUID()],
    );

    await expect(applyUnit(owner, unit)).rejects.toThrow(
      'contract_party holds rows that have no contract and no role',
    );
    const table = await superuser.query<{ relforcerowsecurity: boolean }>(
      `select relforcerowsecurity from pg_class where oid = 'public.contract_party'::regclass`,
    );
    expect(table.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
