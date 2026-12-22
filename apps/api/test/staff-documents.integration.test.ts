import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SEED_CATALOGUE,
  seedStaffDocumentCatalogue,
  type SeedReport,
} from '../src/modules/staff-documents/index.js';
import {
  documentRequirements,
  documentTypes,
  staffRoles,
  tenants,
} from '../src/platform/database/schema/index.js';
import { Database } from '../src/platform/database/database.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TENANT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TENANT_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const DENIED = '42501';

let postgres: MigratedPostgres;
let database: Database;
let provisioning: Database;
let seeded: SeedReport;

/** The catalogue is seeded by provisioning, never by the runtime role. */
const seed = (tenantId: string) =>
  provisioning.withTenant(tenantId, (tx) => seedStaffDocumentCatalogue(tx, tenantId));

const inTenant = <T>(tenantId: string, fn: (transaction: TenantTransaction) => Promise<T>) =>
  database.withTenant(tenantId, fn);

/** The SQLSTATE of a refused statement, run in a transaction of its own. */
async function refusal(
  tenantId: string,
  statement: (transaction: TenantTransaction) => PromiseLike<unknown>,
): Promise<string | undefined> {
  try {
    await inTenant(tenantId, async (transaction) => {
      await statement(transaction);
    });
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  return undefined;
}

async function requirementBySeedKey(transaction: TenantTransaction, seedKey: string) {
  const [row] = await transaction
    .select()
    .from(documentRequirements)
    .where(eq(documentRequirements.seedKey, seedKey));
  if (row === undefined) throw new Error(`no requirement ${seedKey}`);
  return row;
}

const setRequirement = (
  transaction: TenantTransaction,
  seedKey: string,
  values: Partial<typeof documentRequirements.$inferInsert>,
) =>
  transaction
    .update(documentRequirements)
    .set(values)
    .where(eq(documentRequirements.seedKey, seedKey));

const ADVISORY_LAW_ROW = 'baseline/P-ILOE/any/any';
const LAW_ROW = 'hse_manager/C-OHS-DM/dubai/any';
const PRACTICE_ROW = 'hse_manager/C-NEBOSH/any/any';

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await drizzle(postgres.adminPool)
    .insert(tenants)
    .values([
      { id: TENANT_A, name: 'Tenant A' },
      { id: TENANT_B, name: 'Tenant B' },
      { id: TENANT_C, name: 'Tenant C' },
      { id: TENANT_D, name: 'Tenant D' },
    ]);
  provisioning = new Database(postgres.adminPool, 10_000, { requireRestrictedRole: false });
  database = postgres.createAppDatabase(2);
  seeded = await seed(TENANT_A);
});

afterAll(async () => {
  await postgres.stop();
});

describe('seeding a tenant', () => {
  it('writes the whole catalogue on a provisioning connection', () => {
    expect(seeded).toEqual({
      documentTypes: 49,
      staffRoles: SEED_CATALOGUE.staffRoles.length,
      requirements: SEED_CATALOGUE.requirements.length,
      conflicts: { documentTypes: [], staffRoles: [] },
      lawRows: [],
      inactiveRequirements: [],
      reactivatedTypes: [],
    });
  });

  it('adds nothing when run again', async () => {
    const again = await seed(TENANT_A);

    expect(again).toMatchObject({ documentTypes: 0, staffRoles: 0, requirements: 0 });
  });

  it('links each requirement to its role, and the baseline to none', async () => {
    const baseline = await inTenant(TENANT_A, (tx) =>
      tx
        .select({ code: documentTypes.code })
        .from(documentRequirements)
        .innerJoin(documentTypes, eq(documentTypes.id, documentRequirements.documentTypeId))
        .where(isNull(documentRequirements.staffRoleId)),
    );
    const crane = await inTenant(TENANT_A, (tx) =>
      tx
        .select({ code: documentTypes.code })
        .from(documentRequirements)
        .innerJoin(documentTypes, eq(documentTypes.id, documentRequirements.documentTypeId))
        .innerJoin(staffRoles, eq(staffRoles.id, documentRequirements.staffRoleId))
        .where(
          and(eq(staffRoles.code, 'crane_operator'), eq(documentRequirements.severity, 'blocking')),
        ),
    );

    expect(baseline).toHaveLength(8);
    expect(crane).toEqual([{ code: 'C-CRANE' }]);
  });
});

describe('tenant isolation', () => {
  it.each([
    ['document_type', documentTypes],
    ['staff_role', staffRoles],
    ['document_requirement', documentRequirements],
  ])('shows another tenant no row of %s', async (_name, table) => {
    const rows = await inTenant(TENANT_B, (tx) => tx.select({ id: table.id }).from(table));

    expect(rows).toEqual([]);
  });

  it('refuses a row written for another tenant', async () => {
    const code = await refusal(TENANT_B, (tx) =>
      tx.insert(staffRoles).values({
        tenantId: TENANT_A,
        origin: 'tenant',
        catalogueVersion: 1,
        code: 'intruder',
        nameEn: 'Intruder',
        nameAr: 'دخيل',
        departmentCode: 'none',
        tier: 'trade',
        partyTypes: ['main_contractor'],
        sortOrder: 1,
      }),
    );

    expect(code).toBe(DENIED);
  });

  it('seeds a second tenant without touching the first', async () => {
    const other = await seed(TENANT_B);

    expect(other.documentTypes).toBe(49);
  });
});

describe('what the runtime role may not do', () => {
  it.each([
    ['delete a document type', sql`delete from document_type`],
    ['delete a requirement', sql`delete from document_requirement`],
    ['delete a staff role', sql`delete from staff_role`],
    ['rename a type code', sql`update document_type set code = 'X'`],
    ['lower a sensitivity', sql`update document_type set sensitivity = 'S0'`],
    ['unflag health data', sql`update document_type set health = false`],
    ['change the basis of a requirement', sql`update document_requirement set basis = 'practice'`],
  ])('cannot %s', async (_name, statement) => {
    expect(await refusal(TENANT_A, (tx) => tx.execute(statement))).toBe(DENIED);
  });
});

describe('a requirement that states a law', () => {
  it.each([
    ['deactivated', { active: false }],
    ['lowered', { severity: 'advisory' }],
    ['moved to another emirate', { emirateProfile: 'abu_dhabi' }],
    ['narrowed to one regime', { appliesToRegime: 'uae_national' }],
  ])('cannot be %s', async (_name, values) => {
    const code = await refusal(TENANT_A, (tx) => setRequirement(tx, LAW_ROW, values));

    expect(code).toBe(CHECK_VIOLATION);
  });

  it('may be tightened, and its note edited', async () => {
    const row = await inTenant(TENANT_A, async (tx) => {
      await setRequirement(tx, ADVISORY_LAW_ROW, { severity: 'blocking', note: 'Ours' });
      return requirementBySeedKey(tx, ADVISORY_LAW_ROW);
    });

    expect(row).toMatchObject({ severity: 'blocking', note: 'Ours' });
  });

  it('cannot be declared by a tenant', async () => {
    const code = await refusal(TENANT_A, async (tx) => {
      const law = await requirementBySeedKey(tx, LAW_ROW);
      await tx.insert(documentRequirements).values({
        tenantId: TENANT_A,
        origin: 'tenant',
        catalogueVersion: 1,
        documentTypeId: law.documentTypeId,
        severity: 'blocking',
        basis: 'law',
        emirateProfile: 'any',
        appliesToRegime: 'any',
      });
    });

    expect(code).toBe(CHECK_VIOLATION);
  });
});

describe('what a tenant changed', () => {
  it('survives seeding again, deactivated and re-scoped rows included', async () => {
    await inTenant(TENANT_A, async (tx) => {
      await setRequirement(tx, PRACTICE_ROW, { active: false });
      await setRequirement(tx, 'planner/P-DEGREE/any/any', { emirateProfile: 'dubai' });
    });

    const again = await seed(TENANT_A);
    const row = await inTenant(TENANT_A, (tx) => requirementBySeedKey(tx, PRACTICE_ROW));

    expect(again.requirements).toBe(0);
    expect(row.active).toBe(false);
  });

  it('refuses a second active row for the same role, type, emirate and regime', async () => {
    const code = await refusal(TENANT_A, async (tx) => {
      const taken = await requirementBySeedKey(tx, LAW_ROW);
      await tx.insert(documentRequirements).values({
        tenantId: TENANT_A,
        origin: 'tenant',
        catalogueVersion: 1,
        staffRoleId: taken.staffRoleId,
        documentTypeId: taken.documentTypeId,
        severity: 'advisory',
        basis: 'practice',
        emirateProfile: taken.emirateProfile,
        appliesToRegime: taken.appliesToRegime,
      });
    });

    expect(code).toBe(UNIQUE_VIOLATION);
  });
});

const ownType = (tenantId: string, values: object = {}) => ({
  tenantId,
  origin: 'tenant',
  catalogueVersion: 1,
  code: 'C-CRANE',
  nameEn: 'Our crane card',
  nameAr: 'بطاقة الرافعة',
  subjectKind: 'person',
  domain: 'competency',
  statusCategory: 'competency',
  sensitivity: 'S1',
  health: false,
  hasNumber: false,
  numberRequired: false,
  hasExpiry: true,
  expirySource: 'own',
  defaultAlertOffsetsDays: [60],
  alertAudience: ['hr_officer'],
  emirateProfile: 'any',
  legalBasis: 'practice',
  ...values,
});

describe('what the runtime role may not write', () => {
  it.each([
    ['a system type', { code: 'X-SYSTEM', origin: 'system' }, DENIED],
    ['a type that states a law', { code: 'X-LAW', legalBasis: 'law' }, CHECK_VIOLATION],
    [
      'an empty alert offset',
      { code: 'X-NULL', defaultAlertOffsetsDays: [60, null] },
      CHECK_VIOLATION,
    ],
  ])('refuses %s', async (_name, values, expected) => {
    const code = await refusal(TENANT_B, (tx) =>
      tx.insert(documentTypes).values(ownType(TENANT_B, values)),
    );

    expect(code).toBe(expected);
  });

  it('refuses the seed itself', async () => {
    const code = await refusal(TENANT_C, (tx) => seedStaffDocumentCatalogue(tx, TENANT_C));

    expect(code).toBe(DENIED);
  });
});

describe('a code the tenant already uses', () => {
  it('is reported, not adopted: the tenant row gets no system requirement', async () => {
    await inTenant(TENANT_C, async (tx) => {
      await tx.insert(documentTypes).values(ownType(TENANT_C));
    });

    const report = await seed(TENANT_C);
    const attached = await inTenant(TENANT_C, (tx) =>
      tx
        .select({ id: documentRequirements.id })
        .from(documentRequirements)
        .innerJoin(documentTypes, eq(documentTypes.id, documentRequirements.documentTypeId))
        .where(eq(documentTypes.code, 'C-CRANE')),
    );

    expect(report.conflicts).toEqual({ documentTypes: ['C-CRANE'], staffRoles: [] });
    expect(report.documentTypes).toBe(48);
    expect(attached).toEqual([]);
  });
});

describe('two seeds at once', () => {
  it('write the catalogue exactly once', async () => {
    const [first, second] = await Promise.all([seed(TENANT_D), seed(TENANT_D)]);

    expect(first.documentTypes + second.documentTypes).toBe(49);
    expect(first.requirements + second.requirements).toBe(SEED_CATALOGUE.requirements.length);
  });
});
