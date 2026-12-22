import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedTrades } from '../src/modules/roster/index.js';
import type { Database } from '../src/platform/database/database.js';
import {
  organisations,
  participants,
  projectPeople,
  projects,
  tenants,
  trades,
  workers,
} from '../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TENANT = uuid(1);
const PROJECT = uuid(2);
const OTHER_PROJECT = uuid(3);
const CLIENT = uuid(10);
const CONSULTANT = uuid(11);
const CONTRACTOR = uuid(12);
const MEP = uuid(13);
const SUBCONTRACTOR = uuid(14);
const OUTSIDER = uuid(15);

let postgres: MigratedPostgres;
let database: Database;

/** A transaction of the application role in one party's scope on one project. */
const asParty = <T>(
  organisationId: string,
  work: (transaction: TenantTransaction) => Promise<T>,
  projectId = PROJECT,
) =>
  database.withTenant(TENANT, async (transaction) => {
    await transaction.execute(
      sql`select set_config('app.project_id', ${projectId}, true), set_config('app.party_org_id', ${organisationId}, true)`,
    );
    return work(transaction);
  });

/** The constraint or SQLSTATE that refused `work`, or `undefined` when it went through. */
async function refusal(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
  } catch (error) {
    const cause = ((error as { cause?: unknown }).cause ?? error) as {
      constraint?: string;
      code?: string;
    };
    return cause.constraint ?? cause.code;
  }
  return undefined;
}

const addWorker = (holder: string, employer: string, fullName = 'Test Person') =>
  asParty(holder, async (transaction) => {
    const [row] = await transaction
      .insert(workers)
      .values({ tenantId: TENANT, ownerOrgId: holder, employerOrgId: employer, fullName })
      .returning({ id: workers.id });
    return row?.id ?? '';
  });

const tradeId = async (code: string) =>
  (await postgres.adminPool.query<{ id: string }>('select id from trade where code = $1', [code]))
    .rows[0]?.id ?? '';

const assign = async (
  holder: string,
  employer: string,
  workerId: string,
  projectId = PROJECT,
): Promise<unknown> => {
  const mason = await tradeId('mason');
  return asParty(
    holder,
    (transaction) =>
      transaction.insert(projectPeople).values({
        tenantId: TENANT,
        projectId,
        ownerOrgId: holder,
        employerOrgId: employer,
        workerId,
        tradeId: mason,
        fromDate: '2026-01-05',
      }),
    projectId,
  );
};

const appointment = (
  organisationId: string,
  partyType: string,
  accessMode: 'user' | 'record_only',
  projectId = PROJECT,
) => ({
  tenantId: TENANT,
  projectId,
  organisationId,
  partyType,
  accessMode,
  status: 'active',
});

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  database = postgres.createAppDatabase(4);
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values({ id: TENANT, name: 'T' });
  await admin.insert(projects).values(
    [PROJECT, OTHER_PROJECT].map((id, index) => ({
      id,
      tenantId: TENANT,
      code: `PRJ${String(index)}`,
      name: 'Project',
    })),
  );
  await admin.insert(organisations).values(
    [CLIENT, CONSULTANT, CONTRACTOR, MEP, SUBCONTRACTOR, OUTSIDER].map((id) => ({
      id,
      tenantId: TENANT,
      legalNameEn: `Org ${id}`,
      partyTypes: ['main_contractor'],
    })),
  );
  await admin
    .insert(participants)
    .values([
      appointment(CLIENT, 'developer', 'user'),
      appointment(CONSULTANT, 'lead_consultant', 'user'),
      appointment(CONTRACTOR, 'main_contractor', 'user'),
      appointment(MEP, 'enabling_contractor', 'user'),
      appointment(SUBCONTRACTOR, 'domestic_subcontractor', 'record_only'),
    ]);
  // Trades are reference data: provisioning writes them, the application only reads.
  await admin.transaction((transaction) =>
    seedTrades(transaction as unknown as TenantTransaction, TENANT),
  );
});

afterAll(async () => {
  await postgres.stop();
});

describe('who holds a worker', () => {
  it('lets an employer hold its own, and the main contractor those of a record-only one', async () => {
    const own = await addWorker(MEP, MEP);
    const held = await addWorker(CONTRACTOR, SUBCONTRACTOR);

    await expect(assign(MEP, MEP, own)).resolves.toBeDefined();
    await expect(assign(CONTRACTOR, SUBCONTRACTOR, held)).resolves.toBeDefined();
  });

  it.each([
    ['the main contractor for an employer with logins', CONTRACTOR, MEP],
    ['another company for a record-only employer', MEP, SUBCONTRACTOR],
    ['the client for a record-only employer', CLIENT, SUBCONTRACTOR],
    ['a record-only employer for itself', SUBCONTRACTOR, SUBCONTRACTOR],
  ])('refuses %s', async (_name, holder, employer) => {
    expect(await refusal(addWorker(holder, employer))).toBe('worker_holder_rule');
  });

  it('refuses a row written in another company’s name', async () => {
    const forged = asParty(CONSULTANT, (transaction) =>
      transaction
        .insert(workers)
        .values({ tenantId: TENANT, ownerOrgId: MEP, employerOrgId: MEP, fullName: 'Forged' }),
    );

    expect(await refusal(forged)).toBe('42501');
  });

  it('refuses an assignment on a project the employer is not on', async () => {
    const own = await addWorker(MEP, MEP);

    expect(await refusal(assign(MEP, MEP, own, OTHER_PROJECT))).toBe('project_person_holder_rule');
  });

  it('refuses an assignment that names another employer than the worker has', async () => {
    const own = await addWorker(MEP, MEP);

    expect(await refusal(assign(MEP, CONTRACTOR, own))).toBe('project_person_holder_rule');
    const held = await addWorker(CONTRACTOR, SUBCONTRACTOR);
    expect(await refusal(assign(CONTRACTOR, CONTRACTOR, held))).toBe('project_person_worker_fk');
  });
});

describe('who reads a named worker', () => {
  it.each([
    ['the client', CLIENT],
    ['the consultant', CONSULTANT],
    ['another contractor', CONTRACTOR],
  ])('shows %s no row of a company’s people', async (_name, reader) => {
    const id = await addWorker(MEP, MEP, 'Held By Mep');
    await assign(MEP, MEP, id);

    const seen = await asParty(reader, async (transaction) => ({
      people: await transaction.select().from(workers).where(eq(workers.id, id)),
      roster: await transaction.select().from(projectPeople).where(eq(projectPeople.workerId, id)),
    }));
    const own = await asParty(MEP, (transaction) =>
      transaction.select().from(projectPeople).where(eq(projectPeople.workerId, id)),
    );

    expect(seen).toEqual({ people: [], roster: [] });
    expect(own).toHaveLength(1);
  });

  it('keeps an assignment inside its project', async () => {
    const seen = await asParty(
      MEP,
      (transaction) => transaction.select().from(projectPeople),
      OTHER_PROJECT,
    );

    expect(seen).toEqual([]);
  });

  it('refuses a delete', async () => {
    const deletion = asParty(MEP, (transaction) => transaction.delete(workers));

    expect(await refusal(deletion)).toBe('42501');
  });

  it('refuses a second open assignment of one worker', async () => {
    const own = await addWorker(MEP, MEP);
    await assign(MEP, MEP, own);

    expect(await refusal(assign(MEP, MEP, own))).toBe('project_person_open_unique');
  });
});

describe('trades', () => {
  it('are read, never written, by the application', async () => {
    const write = database.withTenant(TENANT, (transaction) =>
      transaction.insert(trades).values({ tenantId: TENANT, code: 'x', nameEn: 'X', nameAr: 'س' }),
    );

    expect(await refusal(write)).toBe('42501');
  });
});
