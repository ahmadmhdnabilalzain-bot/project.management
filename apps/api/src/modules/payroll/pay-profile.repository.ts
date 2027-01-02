/**
 * The rows of pay terms. The transaction is scoped to the employing company: row security shows it
 * its own rows only, and the explicit holder filter is there for the indexes and the reader.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lte, ne } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { workers } from '../roster/roster.schema.js';
import { personRecords } from '../staff-documents/person.schema.js';
import { payProfiles } from './payroll.schema.js';

export type PayProfileRow = typeof payProfiles.$inferSelect;
export type NewPayProfileRow = typeof payProfiles.$inferInsert;

export interface OwnWorker {
  readonly workerId: string;
  readonly personId: string;
  readonly fullName: string;
}

/** Workers the company both holds and employs, with an active person record, by worker id. */
export async function ownWorkers(
  tx: TenantTransaction,
  ownerOrgId: string,
  page: { readonly after?: string | undefined; readonly limit: number } | { readonly id: string },
): Promise<OwnWorker[]> {
  const chosen =
    'id' in page
      ? eq(personRecords.workerId, page.id)
      : page.after === undefined
        ? undefined
        : gt(personRecords.workerId, page.after);
  const query = tx
    .select({
      workerId: workers.id,
      personId: personRecords.id,
      fullName: workers.fullName,
    })
    .from(personRecords)
    .innerJoin(
      workers,
      and(eq(workers.tenantId, personRecords.tenantId), eq(workers.id, personRecords.workerId)),
    )
    .where(
      and(
        eq(personRecords.ownerOrgId, ownerOrgId),
        eq(personRecords.employerOrgId, ownerOrgId),
        isNotNull(personRecords.workerId),
        ne(personRecords.status, 'offboarded'),
        chosen,
      ),
    )
    .orderBy(asc(personRecords.workerId));
  return 'id' in page ? query : query.limit(page.limit);
}

/** The newest revision of each of these workers. */
export async function newestProfiles(
  tx: TenantTransaction,
  ownerOrgId: string,
  workerIds: readonly string[],
): Promise<Map<string, PayProfileRow>> {
  if (workerIds.length === 0) return new Map();
  const rows = await tx
    .selectDistinctOn([payProfiles.workerId])
    .from(payProfiles)
    .where(
      and(eq(payProfiles.ownerOrgId, ownerOrgId), inArray(payProfiles.workerId, [...workerIds])),
    )
    .orderBy(payProfiles.workerId, desc(payProfiles.revision));
  return new Map(rows.map((row) => [row.workerId, row]));
}

/**
 * The terms in force in a month, one row a worker: those that started last, and of two for the same
 * start the newer. A worker whose service ended before the month is left out.
 */
export async function profilesInForce(
  tx: TenantTransaction,
  ownerOrgId: string,
  month: { readonly first: string; readonly last: string },
): Promise<PayProfileRow[]> {
  const rows = await tx
    .selectDistinctOn([payProfiles.workerId])
    .from(payProfiles)
    .where(and(eq(payProfiles.ownerOrgId, ownerOrgId), lte(payProfiles.effectiveFrom, month.first)))
    .orderBy(payProfiles.workerId, desc(payProfiles.effectiveFrom), desc(payProfiles.revision));
  return rows.filter(
    (row) => row.startDate <= month.last && (row.endDate === null || row.endDate >= month.first),
  );
}

/** Adds a revision. False when another caller took its number first. */
export async function insertProfile(
  tx: TenantTransaction,
  row: NewPayProfileRow,
): Promise<boolean> {
  const added = await tx
    .insert(payProfiles)
    .values(row)
    .onConflictDoNothing()
    .returning({ id: payProfiles.id });
  return added.length > 0;
}

/** Whether this person added terms, since a moment, for any of these workers. */
export async function changedTermsOf(
  tx: TenantTransaction,
  ownerOrgId: string,
  change: { readonly userId: string; readonly since: Date; readonly workerIds: readonly string[] },
): Promise<boolean> {
  if (change.workerIds.length === 0) return false;
  const rows = await tx
    .select({ id: payProfiles.id })
    .from(payProfiles)
    .where(
      and(
        eq(payProfiles.ownerOrgId, ownerOrgId),
        eq(payProfiles.createdBy, change.userId),
        gte(payProfiles.createdAt, change.since),
        inArray(payProfiles.workerId, [...change.workerIds]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
