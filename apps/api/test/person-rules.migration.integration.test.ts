import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { databaseUpTo } from './support/migrate-up-to.js';

/** An installation that already has workers gets their person records when it is upgraded. */

/** The last migration on main before the person records. */
const BEFORE = 76;

let postgres: PostgresFixture;
let scratch: string;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'person-rules-'));
  postgres = await startPostgres();
});

afterAll(async () => {
  await postgres.stop();
  rmSync(scratch, { recursive: true, force: true });
});

describe('the upgrade', () => {
  it('makes one record for every worker that is already there', async () => {
    const database = await databaseUpTo(postgres, scratch, 'person_rules', BEFORE);
    try {
      const [tenant, company, worker] = [randomUUID(), randomUUID(), randomUUID()];
      await database.admin.query(`insert into tenants (id, name) values ($1, 'T')`, [tenant]);
      await database.admin.query(
        `insert into organisations (id, tenant_id, legal_name_en, party_types)
         values ($1, $2, 'C', '{main_contractor}')`,
        [company, tenant],
      );
      await database.admin.query(
        `insert into worker (id, tenant_id, owner_org_id, employer_org_id, full_name, is_synthetic)
         values ($1, $2, $3, $3, 'Old Worker', true)`,
        [worker, tenant, company],
      );

      await database.finish();

      const { rows } = await database.admin.query(
        `select tenant_id, owner_org_id, employer_org_id, subject_kind, status, is_synthetic
         from person_record where worker_id = $1`,
        [worker],
      );
      expect(rows).toEqual([
        {
          tenant_id: tenant,
          owner_org_id: company,
          employer_org_id: company,
          subject_kind: 'worker',
          status: 'active',
          is_synthetic: true,
        },
      ]);
      // The lift of FORCE for the backfill is undone.
      const forced = await database.admin.query(
        `select relname from pg_class where relname in ('worker', 'person_record')
         and relforcerowsecurity order by 1`,
      );
      expect(forced.rows.map((row: { relname: string }) => row.relname)).toEqual([
        'person_record',
        'worker',
      ]);
    } finally {
      await database.close();
    }
  });
});
