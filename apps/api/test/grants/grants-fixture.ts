import { sql } from 'drizzle-orm';
import type { Database } from '../../src/platform/database/database.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { RECORD_ONLY_TYPES } from '../../src/platform/database/schema/tenancy-enums.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { sampleTableMigrationSql, SAMPLE_RECORD_TYPE, SAMPLE_TABLE } from './sample-grt-table.js';

/** Fixed ids so a failure names the party: contractor C, consultant K, client D, outsider O. */
export const IDS = {
  tenantA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  tenantB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  projectA1: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  projectA2: 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
  projectB1: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1',
  /** Contractor of tenant A, a participant of projects A1 and A2. */
  contractor: 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0',
  /** Consultant of tenant A, a participant of A1 and A2. */
  consultant: 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  /** Client of tenant A, a participant of A1 only. */
  client: 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2',
  /** An organisation of tenant A that is no participant of any project. */
  outsider: 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3',
  /** A participant of A1 whose participation was removed. */
  removed: 'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4',
  /** Contractor of tenant B, a participant of B1. */
  otherTenantContractor: 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0',
  /** A live subcontractor of A1: record-only, so it has no login and no grant (L-061). */
  subcontractor: 'c5c5c5c5-c5c5-4c5c-8c5c-c5c5c5c5c5c5',
  user: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0',
} as const;

export type PartyKey = 'contractor' | 'consultant' | 'client' | 'outsider' | 'removed';

export interface GrantsFixture {
  readonly postgres: MigratedPostgres;
  /** One pooled connection by default, so a scope that leaked between transactions would show. */
  readonly database: Database;
  readonly grants: RecordGrantService;
  /** Runs `fn` as `org` on `project` of `tenant`, in one transaction. */
  asParty<T>(
    org: string,
    fn: (transaction: TenantTransaction) => Promise<T>,
    scope?: { tenantId?: string; projectId?: string },
  ): Promise<T>;
  /** Inserts a sample note as `org` and makes `org` its originator, the way a module does. */
  createNote(
    org: string,
    id: string,
    scope?: { tenantId?: string; projectId?: string },
  ): Promise<void>;
  /** The ids of the sample notes `org` sees on `project`. */
  visibleNotes(org: string, scope?: { tenantId?: string; projectId?: string }): Promise<string[]>;
  stop(): Promise<void>;
}

/** The login mode a party of this type takes: record-only where the catalogue demands it (L-061). */
export function accessModeOf(partyType: string): 'user' | 'record_only' {
  return (RECORD_ONLY_TYPES as readonly string[]).includes(partyType) ? 'record_only' : 'user';
}

let noteSequence = 0;
/** A unique uuid per call, in the lowercase form Postgres returns. */
export function newId(): string {
  noteSequence += 1;
  return `99999999-9999-4999-8999-${String(noteSequence).padStart(12, '0')}`;
}

export async function startGrantsFixture(
  options: { poolMax?: number } = {},
): Promise<GrantsFixture> {
  const postgres = await startMigratedPostgres();
  const admin = postgres.adminPool;
  await admin.query(`insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')`, [
    IDS.tenantA,
    IDS.tenantB,
  ]);
  await admin.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $4, 'A / Tower 1', 'AAA1'), ($2, $4, 'A / Tower 2', 'AAA2'), ($3, $5, 'B / Villa', 'BBB1')`,
    [IDS.projectA1, IDS.projectA2, IDS.projectB1, IDS.tenantA, IDS.tenantB],
  );
  const org = (id: string, tenant: string, name: string, type: string) =>
    admin.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4::text[])`,
      [id, tenant, name, `{${type}}`],
    );
  await org(IDS.contractor, IDS.tenantA, 'Contractor', 'main_contractor');
  await org(IDS.consultant, IDS.tenantA, 'Consultant', 'lead_consultant');
  await org(IDS.client, IDS.tenantA, 'Client', 'developer');
  await org(IDS.outsider, IDS.tenantA, 'Outsider', 'supplier');
  await org(IDS.removed, IDS.tenantA, 'Removed', 'domestic_subcontractor');
  await org(IDS.subcontractor, IDS.tenantA, 'Subcontractor', 'domestic_subcontractor');
  await org(IDS.otherTenantContractor, IDS.tenantB, 'Other contractor', 'main_contractor');
  const participant = (
    tenant: string,
    project: string,
    orgId: string,
    type: string,
    status: string,
  ) =>
    admin.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
       values ($1, $2, $3, $4, $5, $6)`,
      [tenant, project, orgId, type, status, accessModeOf(type)],
    );
  await participant(IDS.tenantA, IDS.projectA1, IDS.contractor, 'main_contractor', 'active');
  await participant(IDS.tenantA, IDS.projectA2, IDS.contractor, 'main_contractor', 'active');
  await participant(IDS.tenantA, IDS.projectA1, IDS.consultant, 'lead_consultant', 'active');
  await participant(IDS.tenantA, IDS.projectA2, IDS.consultant, 'lead_consultant', 'invited');
  await participant(IDS.tenantA, IDS.projectA1, IDS.client, 'developer', 'active');
  await participant(IDS.tenantA, IDS.projectA1, IDS.removed, 'domestic_subcontractor', 'removed');
  await participant(
    IDS.tenantA,
    IDS.projectA1,
    IDS.subcontractor,
    'domestic_subcontractor',
    'active',
  );
  await participant(
    IDS.tenantB,
    IDS.projectB1,
    IDS.otherTenantContractor,
    'main_contractor',
    'active',
  );

  await admin.query(await sampleTableMigrationSql());

  const database = postgres.createAppDatabase(options.poolMax ?? 1);
  const grants = new RecordGrantService(new AuditWriter());

  const asParty: GrantsFixture['asParty'] = (orgId, fn, scope = {}) =>
    database.withScope(
      {
        tenantId: scope.tenantId ?? IDS.tenantA,
        projectId: scope.projectId ?? IDS.projectA1,
        partyOrgId: orgId,
      },
      fn,
    );
  const createNote: GrantsFixture['createNote'] = (orgId, id, scope) =>
    asParty(
      orgId,
      async (tx) => {
        // No RETURNING: the row is hidden from its own inserter until the originator grant exists.
        await tx.execute(sql`
          insert into ${sql.identifier(SAMPLE_TABLE)} (id, tenant_id, project_id, title)
          values (${id}, ${scope?.tenantId ?? IDS.tenantA}, ${scope?.projectId ?? IDS.projectA1}, 'note')
        `);
        await tx.execute(
          sql`select pm_grants.grant_record_access(${SAMPLE_RECORD_TYPE}::text, ${id}::uuid, ${orgId}::uuid, 'originator'::text)`,
        );
      },
      scope,
    );
  const visibleNotes: GrantsFixture['visibleNotes'] = (orgId, scope) =>
    asParty(
      orgId,
      async (tx) => {
        const result = await tx.execute<{ id: string }>(
          sql`select id from ${sql.identifier(SAMPLE_TABLE)} order by id`,
        );
        return result.rows.map((row) => row.id);
      },
      scope,
    );

  return {
    postgres,
    database,
    grants,
    asParty,
    createNote,
    visibleNotes,
    stop: () => postgres.stop(),
  };
}
