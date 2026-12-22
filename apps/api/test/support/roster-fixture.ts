import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { seedTrades } from '../../src/modules/roster/index.js';
import type { Database } from '../../src/platform/database/database.js';
import {
  organisations,
  participants,
  projectPeople,
  projects,
  tenants,
  workers,
} from '../../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';

/** A migrated database with one tenant, two projects and the trades, for the roster tests. */

export interface Appointment {
  readonly partyType: string;
  readonly project?: 'main' | 'other';
  readonly accessMode?: 'user' | 'record_only';
  readonly status?: 'active' | 'removed';
  readonly deleted?: boolean;
}

export type RosterFixture = Awaited<ReturnType<typeof startRosterFixture>>;

/** The constraint or SQLSTATE that refused `work`, or `undefined` when it went through. */
export async function refusal(work: Promise<unknown>): Promise<string | undefined> {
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

export async function startRosterFixture() {
  const postgres: MigratedPostgres = await startMigratedPostgres();
  const database: Database = postgres.createAppDatabase(4);
  const admin = drizzle(postgres.adminPool);
  const tenantId = randomUUID();
  const projectIds = { main: randomUUID(), other: randomUUID() };
  await admin.insert(tenants).values({ id: tenantId, name: 'T' });
  await admin.insert(projects).values(
    Object.entries(projectIds).map(([code, id]) => ({
      id,
      tenantId,
      code: code.toUpperCase(),
      name: code,
    })),
  );
  await admin.transaction((transaction) =>
    seedTrades(transaction as unknown as TenantTransaction, tenantId),
  );
  const { rows } = await postgres.adminPool.query<{ id: string }>(
    "select id from trade where code = 'mason'",
  );
  const masonId = rows[0]?.id ?? '';

  /** A new organisation with these appointments. */
  async function company(...appointments: Appointment[]): Promise<string> {
    const id = randomUUID();
    await admin.insert(organisations).values({
      id,
      tenantId,
      legalNameEn: `Org ${id}`,
      partyTypes: ['main_contractor'],
    });
    if (appointments.length === 0) return id;
    await admin.insert(participants).values(
      appointments.map((a) => ({
        tenantId,
        projectId: projectIds[a.project ?? 'main'],
        organisationId: id,
        partyType: a.partyType,
        accessMode: a.accessMode ?? 'user',
        status: a.status ?? 'active',
        deletedAt: a.deleted === true ? new Date() : null,
      })),
    );
    return id;
  }

  /** A transaction of the application role in one party's scope on one project. */
  const asParty = <T>(
    partyOrgId: string,
    work: (transaction: TenantTransaction) => Promise<T>,
    projectId = projectIds.main,
  ) => database.withScope({ tenantId, projectId, partyOrgId }, work);

  const addWorker = (holder: string, employer: string, fullName = 'Test Person') =>
    asParty(holder, async (transaction) => {
      const [row] = await transaction
        .insert(workers)
        .values({ tenantId, ownerOrgId: holder, employerOrgId: employer, fullName })
        .returning({ id: workers.id });
      return row?.id ?? '';
    });

  const assignment = (holder: string, employer: string, workerId: string, projectId: string) => ({
    tenantId,
    projectId,
    ownerOrgId: holder,
    employerOrgId: employer,
    workerId,
    tradeId: masonId,
    fromDate: '2026-01-05',
  });

  const assign = (
    holder: string,
    employer: string,
    workerId: string,
    projectId = projectIds.main,
  ): Promise<unknown> =>
    asParty(
      holder,
      (transaction) =>
        transaction.insert(projectPeople).values(assignment(holder, employer, workerId, projectId)),
      projectId,
    );

  return {
    postgres,
    database,
    admin,
    tenantId,
    projectIds,
    company,
    asParty,
    addWorker,
    assignment,
    assign,
  };
}
