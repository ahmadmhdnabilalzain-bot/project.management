import { and, desc, eq, gte, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { projectPeople, trades, workers } from './roster.schema.js';

/**
 * What another module may do with `worker` (RULINGS §5: its port, never the table). Row security
 * and the holder triggers apply as for the roster's own routes: the transaction binds the holder.
 */

export interface NewWorker {
  readonly tenantId: string;
  readonly ownerOrgId: string;
  readonly employerOrgId: string;
  readonly fullName: string;
  readonly createdBy: string;
}

export async function createWorker(tx: TenantTransaction, worker: NewWorker): Promise<string> {
  const [row] = await tx
    .insert(workers)
    .values({ ...worker, updatedBy: worker.createdBy })
    .returning({ id: workers.id });
  if (row === undefined) throw new Error('An insert returned no worker row.');
  return row.id;
}

/** The names of the holder's workers among these ids. */
export async function workerNames(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: workers.id, fullName: workers.fullName })
    .from(workers)
    .where(inArray(workers.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row.fullName]));
}

/** For each of the holder's workers who is on the project's roster now: who employs them. */
export async function rosterEmployers(
  tx: TenantTransaction,
  projectId: string,
  workerIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (workerIds.length === 0) return new Map();
  const rows = await tx
    .select({ workerId: projectPeople.workerId, employerOrgId: projectPeople.employerOrgId })
    .from(projectPeople)
    .where(
      and(
        eq(projectPeople.projectId, projectId),
        ne(projectPeople.status, 'ended'),
        inArray(projectPeople.workerId, [...workerIds]),
      ),
    );
  return new Map(rows.map((row) => [row.workerId, row.employerOrgId]));
}

/** A worker of the caller who was assigned to the project on a day. */
export interface ExpectedWorker {
  readonly workerId: string;
  readonly fullName: string;
  readonly employerOrgId: string;
  readonly tradeCode: string;
}

/**
 * The workers the bound organisation holds whose assignment covers the day. Row security returns
 * nobody else's people, so there is no holder argument to get wrong. One row a worker: an open and
 * an ended assignment may both cover a day.
 */
export async function expectedWorkers(
  tx: TenantTransaction,
  projectId: string,
  day: string,
): Promise<ExpectedWorker[]> {
  return tx
    .selectDistinctOn([workers.id], {
      workerId: workers.id,
      fullName: workers.fullName,
      employerOrgId: projectPeople.employerOrgId,
      tradeCode: trades.code,
    })
    .from(projectPeople)
    .innerJoin(
      workers,
      and(eq(workers.tenantId, projectPeople.tenantId), eq(workers.id, projectPeople.workerId)),
    )
    .innerJoin(
      trades,
      and(eq(trades.tenantId, projectPeople.tenantId), eq(trades.id, projectPeople.tradeId)),
    )
    .where(
      and(
        eq(projectPeople.projectId, projectId),
        ne(projectPeople.status, 'planned'),
        lte(projectPeople.fromDate, day),
        or(isNull(projectPeople.toDate), gte(projectPeople.toDate, day)),
        eq(workers.status, 'active'),
      ),
    )
    .orderBy(workers.id, desc(projectPeople.fromDate));
}
