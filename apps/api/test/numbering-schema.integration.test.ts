import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { TABLE_CLASSES } from '../src/platform/database/table-classes.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// What the database itself enforces for `record_number_counter` (RLS, grants, CHECKs, foreign
// keys) and the table-class registry. Behaviour of the allocator is in numbering.integration.test.ts.

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PROJECT_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const PROJECT_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';

let postgres: MigratedPostgres;
let database: Database;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(
    `insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')`,
    [TENANT_A, TENANT_B],
  );
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $4, 'A / Tower 1', 'AAA1'), ($2, $4, 'A / Tower 2', 'AAA2'), ($3, $5, 'B / Villa', 'BBB1')`,
    [PROJECT_A1, PROJECT_A2, PROJECT_B1, TENANT_A, TENANT_B],
  );
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

const counterRow = async (projectId: string, series: string) => {
  const { rows } = await postgres.adminPool.query<{ next_value: string }>(
    `select next_value from record_number_counter where project_id = $1 and series = $2`,
    [projectId, series],
  );
  return rows[0];
};

describe('record_number_counter: the database enforces its own rules', () => {
  const admin = (statement: string, params: unknown[] = []) =>
    postgres.adminPool.query(statement, params);

  it('enables and forces row-level security with the tenant policy', async () => {
    const { rows } = await admin(
      `select c.relrowsecurity, c.relforcerowsecurity,
              (select count(*) from pg_policies p
                where p.tablename = c.relname and p.policyname = 'tenant_project_scope') as policies
         from pg_class c where c.relname = 'record_number_counter'`,
    );

    expect(rows[0]).toMatchObject({
      relrowsecurity: true,
      relforcerowsecurity: true,
      policies: '1',
    });
  });

  it('grants pm_app only what the upsert needs and nothing to anyone else', async () => {
    const { rows } = await admin(
      `select
         has_table_privilege('pm_app', 'record_number_counter', 'SELECT') as can_select,
         has_table_privilege('pm_app', 'record_number_counter', 'INSERT') as can_insert,
         has_table_privilege('pm_app', 'record_number_counter', 'DELETE') as can_delete,
         has_table_privilege('pm_app', 'record_number_counter', 'UPDATE') as can_update_table,
         has_column_privilege('pm_app', 'record_number_counter', 'next_value', 'UPDATE') as can_update_next,
         has_column_privilege('pm_app', 'record_number_counter', 'series', 'UPDATE') as can_update_series,
         has_table_privilege('pm_relay', 'record_number_counter', 'SELECT') as relay_can_select`,
    );

    expect(rows[0]).toEqual({
      can_select: true,
      can_insert: true,
      can_delete: false,
      can_update_table: false,
      can_update_next: true,
      can_update_series: false,
      relay_can_select: false,
    });
    const { rows: grantees } = await admin(
      `select distinct grantee from information_schema.role_table_grants
        where table_name = 'record_number_counter' and grantee not in ('pm_migrator', 'pm_app')`,
    );
    expect(grantees).toEqual([]);
  });

  it.each([
    ['a series that is not upper case', `'wir'`, '5', 'record_number_counter_series_valid'],
    ['a one-character series', `'W'`, '5', 'record_number_counter_series_valid'],
    ['a next value below 2', `'WIR'`, '1', 'record_number_counter_next_value_positive'],
  ])('rejects %s', async (_label, series, nextValue, constraint) => {
    const attempt = admin(
      `insert into record_number_counter (tenant_id, project_id, series, next_value)
       values ($1, $2, ${series}, ${nextValue})`,
      [TENANT_A, PROJECT_A1],
    );

    await expect(attempt).rejects.toThrow(constraint);
  });

  it("rejects a counter that names another tenant's project (composite foreign key)", async () => {
    const attempt = admin(
      `insert into record_number_counter (tenant_id, project_id, series, next_value)
       values ($1, $2, 'FKX', 2)`,
      [TENANT_A, PROJECT_B1],
    );

    await expect(attempt).rejects.toThrow('record_number_counter_project_fk');
  });

  it('refuses an insert whose tenant is not the one bound to the transaction (WITH CHECK)', async () => {
    const attempt = database.withScope({ tenantId: TENANT_B, projectId: PROJECT_A1 }, (tx) =>
      tx.execute(sql`
        insert into record_number_counter (tenant_id, project_id, series, next_value)
        values (${TENANT_A}, ${PROJECT_A1}, 'WCK', 2)
      `),
    );

    // Drizzle wraps the driver error: the Postgres message is on `cause`.
    await expect(attempt).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/row-level security/),
    );
    expect(await counterRow(PROJECT_A1, 'WCK')).toBeUndefined();
  });

  it('rejects a second project in one tenant with the same code, and a malformed code', async () => {
    await expect(
      admin(`update projects set code = 'AAA1' where id = $1`, [PROJECT_A2]),
    ).rejects.toThrow('projects_tenant_code_uq');
    await expect(
      admin(`update projects set code = 'dxb-1' where id = $1`, [PROJECT_A2]),
    ).rejects.toThrow('projects_code_valid');
    // Two tenants may use the same code.
    await admin(`update projects set code = 'AAA1' where id = $1`, [PROJECT_B1]);
    await admin(`update projects set code = 'BBB1' where id = $1`, [PROJECT_B1]);
  });
});

describe('table class registry', () => {
  it('lists record_number_counter as WSH and matches the live catalogue', async () => {
    expect(TABLE_CLASSES['record_number_counter']).toBe('WSH');
    for (const [table, tableClass] of Object.entries(TABLE_CLASSES)) {
      const { rows } = await postgres.adminPool.query<{
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
        has_tenant_id: boolean;
        has_project_id: boolean;
      }>(
        `select c.relrowsecurity, c.relforcerowsecurity,
                exists (select 1 from information_schema.columns
                         where table_name = c.relname and column_name = 'tenant_id') as has_tenant_id,
                exists (select 1 from information_schema.columns
                         where table_name = c.relname and column_name = 'project_id') as has_project_id
           from pg_class c where c.relname = $1 and c.relkind = 'r'`,
        [table],
      );

      expect(rows, `${table} must exist`).toHaveLength(1);
      expect(rows[0]).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
      if (tableClass === 'WSH') {
        expect(rows[0], `${table} is WSH and needs tenant_id and project_id`).toMatchObject({
          has_tenant_id: true,
          has_project_id: true,
        });
      }
    }
  });
});
