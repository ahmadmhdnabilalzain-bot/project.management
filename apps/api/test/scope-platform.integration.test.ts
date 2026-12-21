import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// What `withScope` binds, and what the first WSH table (record_number_counter) does with it,
// against the real RLS policy as the runtime role pm_app. Rule coverage of the policy shape
// itself is in table-class-fitness.integration.test.ts.

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PROJECT_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const PROJECT_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const ORG = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const PARTICIPANT = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';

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
  await adminPool.query(
    `insert into record_number_counter (tenant_id, project_id, series, next_value) values
       ($1, $3, 'RFI', 2), ($1, $4, 'RFI', 5), ($2, $5, 'RFI', 9)`,
    [TENANT_A, TENANT_B, PROJECT_A1, PROJECT_A2, PROJECT_B1],
  );
  // One connection, so every transaction below reuses it: a setting that leaked would show.
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

const counters = (rows: { project_id: string; next_value: string }[]) =>
  rows.map((row) => `${row.project_id}:${row.next_value}`);

const readCounters = (tx: Parameters<Parameters<Database['withScope']>[1]>[0]) =>
  tx
    .execute<{ project_id: string; next_value: string }>(
      sql`select project_id, next_value from record_number_counter order by project_id`,
    )
    .then((result) => counters(result.rows));

describe('withScope and the WSH policy of record_number_counter', () => {
  it('shows exactly the rows of the bound tenant and project', async () => {
    const a1 = await database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1 },
      readCounters,
    );
    const a2 = await database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A2 },
      readCounters,
    );

    expect(a1).toEqual([`${PROJECT_A1}:2`]);
    expect(a2).toEqual([`${PROJECT_A2}:5`]);
  });

  it('fails closed when no project is bound, even for the right tenant', async () => {
    const tenantOnly = await database.withScope({ tenantId: TENANT_A }, readCounters);
    const plainTenant = await database.withTenant(TENANT_A, readCounters);

    expect(tenantOnly).toEqual([]);
    expect(plainTenant).toEqual([]);
  });

  it("does not show another tenant's project, whatever project id the scope names", async () => {
    const crossTenant = await database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_B1 },
      readCounters,
    );

    expect(crossTenant).toEqual([]);
  });

  it('refuses a write outside the bound project (WITH CHECK)', async () => {
    const attempt = database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, (tx) =>
      tx.execute(sql`
        insert into record_number_counter (tenant_id, project_id, series, next_value)
        values (${TENANT_A}, ${PROJECT_A2}, 'WCK', 2)
      `),
    );

    await expect(attempt).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/row-level security/),
    );
  });

  it('binds the party organisation, participant and principal keys, and leaves unset ones NULL', async () => {
    const bound = await database.withScope(
      {
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        partyOrgId: ORG,
        participantId: PARTICIPANT,
        principalKeys: ['user:7', 'role:site_engineer', 'user:7'],
      },
      (tx) =>
        tx.execute<{ org: string | null; participant: string | null; keys: string[] | null }>(sql`
          select nullif(current_setting('app.party_org_id', true), '')::uuid as org,
                 nullif(current_setting('app.participant_id', true), '')::uuid as participant,
                 string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',') as keys
        `),
    );
    const unset = await database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, (tx) =>
      tx.execute<{ org: string | null; participant: string | null; keys: string[] | null }>(sql`
        select nullif(current_setting('app.party_org_id', true), '')::uuid as org,
               nullif(current_setting('app.participant_id', true), '')::uuid as participant,
               string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',') as keys
      `),
    );

    expect(bound.rows[0]).toEqual({
      org: ORG,
      participant: PARTICIPANT,
      keys: ['role:site_engineer', 'user:7'],
    });
    expect(unset.rows[0]).toEqual({ org: null, participant: null, keys: null });
  });

  it('does not leak a scope into the next transaction on the same pooled connection', async () => {
    await database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: ORG, participantId: PARTICIPANT },
      () => Promise.resolve(),
    );

    const after = await database.withTenant(TENANT_B, (tx) =>
      tx.execute<{ project: string | null; org: string | null; participant: string | null }>(sql`
        select nullif(current_setting('app.project_id', true), '') as project,
               nullif(current_setting('app.party_org_id', true), '') as org,
               nullif(current_setting('app.participant_id', true), '') as participant
      `),
    );

    expect(after.rows[0]).toEqual({ project: null, org: null, participant: null });
  });

  it('rolls back on failure, so a failed scoped write leaves the counter alone', async () => {
    const attempt = database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1 },
      async (tx) => {
        await tx.execute(
          sql`update record_number_counter set next_value = next_value + 10 where series = 'RFI'`,
        );
        throw new Error('boom');
      },
    );

    await expect(attempt).rejects.toThrow('boom');
    const { rows } = await postgres.adminPool.query<{ next_value: string }>(
      `select next_value from record_number_counter where project_id = $1`,
      [PROJECT_A1],
    );
    expect(rows).toEqual([{ next_value: '2' }]);
  });
});
