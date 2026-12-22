import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  requirementSeedKey,
  SEED_CATALOGUE,
  type SeedCatalogue,
  type SeedRequirement,
  seedStaffDocumentCatalogue,
  type SeedReport,
} from '../src/modules/staff-documents/index.js';
import { recordMatrixChanges } from '../src/modules/staff-documents/matrix-version.js';
import { Database } from '../src/platform/database/database.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// A later catalogue version over a tenant that has changed its matrix: a law row wins.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SOURCE = 'https://u.ae/en/information-and-services/visa-and-emirates-id/emirates-id';

let postgres: MigratedPostgres;
let provisioning: Database;

const row = (role: string, type: string, over: Partial<SeedRequirement> = {}): SeedRequirement => ({
  role,
  type,
  severity: 'conditional',
  basis: 'law',
  emirateProfile: 'any',
  appliesToRegime: 'any',
  sourceRef: SOURCE,
  note: null,
  ...over,
});

const TAKEN_OVER = row('rigger', 'P-PASSPORT');
const RAISED = row('rigger', 'P-RESVISA', { severity: 'blocking' });
const SWITCHED_OFF_LAW = row('rigger', 'P-ILOE');
const SWITCHED_OFF_PRACTICE = row('rigger', 'C-NEBOSH', { basis: 'practice', sourceRef: null });
const PRACTICE = 'hse_manager/C-NEBOSH/any/any';

/** Version 2: the four rows above, and one seeded practice row that the law now requires. */
const next: SeedCatalogue = {
  ...SEED_CATALOGUE,
  catalogueVersion: 2,
  requirements: [
    ...SEED_CATALOGUE.requirements.map((existing) =>
      requirementSeedKey(existing) === PRACTICE
        ? { ...existing, basis: 'law' as const, sourceRef: SOURCE }
        : existing,
    ),
    TAKEN_OVER,
    RAISED,
    SWITCHED_OFF_LAW,
    SWITCHED_OFF_PRACTICE,
  ],
};

const seed = (catalogue?: SeedCatalogue) =>
  provisioning.withTenant(TENANT, (tx) => seedStaffDocumentCatalogue(tx, TENANT, catalogue));

async function query<T extends Record<string, unknown>>(text: string, values: unknown[] = []) {
  return (await postgres.adminPool.query<T>(text, values)).rows;
}

const tenantRow = (role: string, type: string, severity: string) =>
  query(
    `insert into document_requirement (tenant_id, staff_role_id, document_type_id, origin, severity,
        basis, emirate_profile, applies_to_regime, catalogue_version)
     select $1, r.id, d.id, 'tenant', $4, 'practice', 'any', 'any', 1
       from staff_role r, document_type d
      where r.tenant_id = $1 and r.code = $2 and d.tenant_id = $1 and d.code = $3`,
    [TENANT, role, type, severity],
  );

const held = (role: string, type: string) =>
  query<{
    id: string;
    origin: string;
    basis: string;
    severity: string;
    active: boolean;
    seed_key: string | null;
    row_version: number;
  }>(
    `select q.id, q.origin, q.basis, q.severity, q.active, q.seed_key, q.row_version
       from document_requirement q
       join staff_role r on r.id = q.staff_role_id join document_type d on d.id = q.document_type_id
      where q.tenant_id = $1 and r.code = $2 and d.code = $3`,
    [TENANT, role, type],
  );

const trail = (id: string) =>
  query<{ action: string; event: string | null }>(
    `select a.action, o.payload->>'change_kind' as event
       from audit_event a
       left join outbox_event o on o.aggregate_id = a.record_id and o.aggregate_version > 1
      where a.record_id = $1`,
    [id],
  );

let report: SeedReport;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await query(`insert into tenants (id, name) values ($1, 'A')`, [TENANT]);
  provisioning = new Database(postgres.adminPool, 10_000, { requireRestrictedRole: false });
  await seed();
  await tenantRow('rigger', 'P-PASSPORT', 'blocking');
  await tenantRow('rigger', 'P-RESVISA', 'advisory');
  await query(`update document_requirement set active = false where seed_key = $1`, [PRACTICE]);
  await query(`update document_type set active = false where code in ('P-ILOE', 'C-NEBOSH')`);
  report = await seed(next);
});

afterAll(async () => {
  await postgres.stop();
});

describe('a law row over what the tenant holds', () => {
  it('turns the tenant row into the law row, never weaker than the tenant had it', async () => {
    const [kept] = await held('rigger', 'P-PASSPORT');
    const [raised] = await held('rigger', 'P-RESVISA');

    expect(kept).toMatchObject({
      origin: 'system',
      basis: 'law',
      severity: 'blocking',
      seed_key: requirementSeedKey(TAKEN_OVER),
      row_version: 2,
    });
    expect(raised).toMatchObject({ basis: 'law', severity: 'blocking', row_version: 2 });
    expect(await held('rigger', 'P-PASSPORT')).toHaveLength(1);
    expect(await trail(kept?.id ?? '')).toEqual([
      { action: 'compliance.requirement_changed.severity_changed', event: 'severity_changed' },
    ]);
  });

  it('brings back a row the tenant deactivated, once it states a law', async () => {
    const [back] = await held('hse_manager', 'C-NEBOSH');

    expect(back).toMatchObject({ active: true, basis: 'law' });
    expect((await trail(back?.id ?? '')).map((entry) => entry.action)).toEqual([
      'compliance.requirement_changed.added',
    ]);
  });

  it('names every row it changed, and the types it had to switch on or leave off', () => {
    expect([...report.lawRows].sort()).toEqual(
      [PRACTICE, requirementSeedKey(RAISED), requirementSeedKey(TAKEN_OVER)].sort(),
    );
    expect([...report.reactivatedTypes].sort()).toEqual(['C-NEBOSH', 'P-ILOE']);
  });
});

describe('a requirement of a switched-off type', () => {
  it('switches the type on for a law row, and audits it', async () => {
    const [type] = await query<{ active: boolean; id: string }>(
      `select active, id from document_type where code = 'P-ILOE'`,
    );
    const [added] = await held('rigger', 'P-ILOE');

    expect(type?.active).toBe(true);
    expect(added).toMatchObject({ active: true, basis: 'law' });
    expect((await trail(type?.id ?? '')).map((entry) => entry.action)).toEqual([
      'compliance.document_type_changed',
    ]);
  });
});

describe('seeding the same version again', () => {
  it('changes nothing', async () => {
    const again = await seed(next);

    expect(again).toMatchObject({
      requirements: 0,
      lawRows: [],
      inactiveRequirements: [],
      reactivatedTypes: [],
    });
  });
});

describe('a row added for a type that stays off', () => {
  it('is inactive, reported and publishes nothing', async () => {
    await query(`update document_type set active = false where code = 'P-EID'`);
    const off = row('rigger', 'P-EID', { basis: 'practice', sourceRef: null });
    const later = { ...next, requirements: [...next.requirements, off] };

    const added = await seed(later);
    const [inactive] = await held('rigger', 'P-EID');

    expect(added.inactiveRequirements).toEqual([requirementSeedKey(off)]);
    expect(inactive).toMatchObject({ active: false });
    expect(
      await query(`select 1 from outbox_event where aggregate_id = $1`, [inactive?.id]),
    ).toEqual([]);
  });
});

describe('a matrix version', () => {
  it('is stamped with the time of the write, not the start of its transaction', async () => {
    const [role] = await query<{ id: string }>(`select id from staff_role where code = 'rigger'`);
    const staffRoleId = role?.id ?? '';
    const change = {
      requirementId: randomUUID(),
      rowVersion: 1,
      documentTypeId: randomUUID(),
      changeKind: 'added' as const,
    };

    const startedAt = await provisioning.withTenant(TENANT, async (tx) => {
      const before = await tx.execute<{ at: string }>(sql`select now()::text as at`);
      await tx.execute(sql`select pg_sleep(0.05)`);
      await recordMatrixChanges(tx, new Outbox(), TENANT, { type: 'system' }, [
        { ...change, staffRoleId: null, scope: { kind: 'baseline' } },
        {
          ...change,
          requirementId: randomUUID(),
          staffRoleId,
          scope: { kind: 'role', staffRoleId },
        },
      ]);
      return before.rows[0]?.at;
    });
    const [later] = await query<{ baseline: boolean; role: boolean }>(
      `select (select requirements_changed_at from compliance_settings) > $1::timestamptz as baseline,
              (select requirements_changed_at from staff_role where id = $2) > $1::timestamptz as role`,
      [startedAt, staffRoleId],
    );

    expect(later).toEqual({ baseline: true, role: true });
  });
});
