/**
 * The ledger's migration stops, and names the contracts, where two references of a project differ
 * only in letter case. It renames nothing.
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

describe('the contract-date migration', () => {
  it('stops at references that differ only in case, naming the contracts', async () => {
    const unit = migrationUnit('P-CONDATES');
    const { owner, superuser } = await server.database('dates_guard', unit.stopBefore);
    const [tenant, project] = [randomUUID(), randomUUID()];
    const contracts = [randomUUID(), randomUUID()].sort();
    const client = await superuser.connect();
    try {
      await client.query('set session_replication_role = replica');
      for (const [at, id] of contracts.entries()) {
        await client.query(
          `insert into contract (id, tenant_id, project_id, kind, reference, created_by_participant_id)
           values ($1, $2, $3, 'main', $4, $5)`,
          [id, tenant, project, at === 0 ? 'Main-1' : 'MAIN-1', randomUUID()],
        );
      }
      await client.query('set session_replication_role = origin');
    } finally {
      client.release();
    }

    await expect(applyUnit(owner, unit)).rejects.toMatchObject({
      message: 'contract references differ only in letter case',
      hint: expect.stringContaining(contracts.join(', ')) as unknown,
    });
    const after = await superuser.query(`select reference from contract order by id`);
    expect(after.rows).toEqual([{ reference: 'Main-1' }, { reference: 'MAIN-1' }]);
    const table = await superuser.query(
      `select relforcerowsecurity from pg_class where oid = 'public.contract'::regclass`,
    );
    expect(table.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
