/**
 * The rows of a pay run. The transaction is scoped to the employing company: row security shows it
 * its own rows only, and the explicit holder filter is there for the indexes and the reader.
 */
import type { RulePackPin } from '@pm/payroll';
import { and, asc, eq, getTableColumns, gt, inArray, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { workers } from '../roster/roster.schema.js';
import { personRecords } from '../staff-documents/person.schema.js';
import { payLines, payRuns } from './payroll.schema.js';
import type { PayRunStatus } from './vocabulary.js';

/** Rows in one statement: Postgres takes 65,535 parameters, and a large company passes that. */
const LINES_PER_INSERT = 500;

export type PayRunRow = typeof payRuns.$inferSelect;
export type PayLineRow = typeof payLines.$inferSelect;
export type NewPayLineRow = typeof payLines.$inferInsert;

export interface RunMonth {
  readonly ownerOrgId: string;
  /** The first day of the month. */
  readonly month: string;
}

export interface RunStamp {
  readonly rulePacks: readonly RulePackPin[];
  readonly rulesVerified: boolean;
  readonly actorUserId: string;
}

const runOf = ({ ownerOrgId, month }: RunMonth) =>
  and(eq(payRuns.ownerOrgId, ownerOrgId), eq(payRuns.month, month));

export async function findRun(
  tx: TenantTransaction,
  key: RunMonth,
): Promise<PayRunRow | undefined> {
  const [row] = await tx.select().from(payRuns).where(runOf(key));
  return row;
}

/** Makes the month's draft unless it is there. Two callers at once: one waits for the other. */
export async function insertDraftRun(
  tx: TenantTransaction,
  tenantId: string,
  key: RunMonth,
  stamp: RunStamp,
): Promise<boolean> {
  const rows = await tx
    .insert(payRuns)
    .values({
      tenantId,
      ownerOrgId: key.ownerOrgId,
      month: key.month,
      rulePacks: stamp.rulePacks,
      rulesVerified: stamp.rulesVerified,
      createdBy: stamp.actorUserId,
      updatedBy: stamp.actorUserId,
    })
    .onConflictDoNothing()
    .returning({ id: payRuns.id });
  return rows.length > 0;
}

export async function lockRun(
  tx: TenantTransaction,
  key: RunMonth,
): Promise<PayRunRow | undefined> {
  const [row] = await tx.select().from(payRuns).where(runOf(key)).for('update');
  return row;
}

export async function markCalculated(
  tx: TenantTransaction,
  runId: string,
  stamp: RunStamp,
  rowVersion: number,
): Promise<void> {
  await tx
    .update(payRuns)
    .set({
      status: 'calculated',
      rulePacks: stamp.rulePacks,
      rulesVerified: stamp.rulesVerified,
      calculatedBy: stamp.actorUserId,
      submittedBy: null,
      updatedBy: stamp.actorUserId,
      updatedAt: sql`now()`,
      rowVersion,
    })
    .where(eq(payRuns.id, runId));
}

/** The person record of each worker the company itself employs; any other worker is left out. */
export async function ownPersons(
  tx: TenantTransaction,
  ownerOrgId: string,
  workerIds: readonly string[],
): Promise<Map<string, string>> {
  const rows = await tx
    .select({ workerId: personRecords.workerId, personId: personRecords.id })
    .from(personRecords)
    .where(
      and(
        eq(personRecords.ownerOrgId, ownerOrgId),
        eq(personRecords.employerOrgId, ownerOrgId),
        inArray(personRecords.workerId, [...workerIds]),
      ),
    );
  return new Map(rows.flatMap((row) => (row.workerId ? [[row.workerId, row.personId]] : [])));
}

export async function replaceLines(
  tx: TenantTransaction,
  runId: string,
  rows: NewPayLineRow[],
): Promise<void> {
  await tx.delete(payLines).where(eq(payLines.runId, runId));
  for (let from = 0; from < rows.length; from += LINES_PER_INSERT) {
    await tx.insert(payLines).values(rows.slice(from, from + LINES_PER_INSERT));
  }
}

export interface LinePage {
  /** The last worker of the page before. */
  readonly after?: string | undefined;
  readonly limit: number;
}

/** Lines by worker, each with the worker's name; the whole run without a page. */
export function linesOf(
  tx: TenantTransaction,
  runId: string,
  page?: LinePage,
): Promise<(PayLineRow & { readonly fullName: string })[]> {
  const after = page?.after === undefined ? undefined : gt(payLines.workerId, page.after);
  const query = tx
    .select({ ...getTableColumns(payLines), fullName: workers.fullName })
    .from(payLines)
    .innerJoin(
      workers,
      and(eq(workers.tenantId, payLines.tenantId), eq(workers.id, payLines.workerId)),
    )
    .where(and(eq(payLines.runId, runId), after))
    .orderBy(asc(payLines.workerId));
  return page === undefined ? query : query.limit(page.limit);
}

export async function lineCounts(
  tx: TenantTransaction,
  runId: string,
): Promise<{ readonly lines: number; readonly blocked: number }> {
  const [row] = await tx
    .select({
      lines: sql<number>`count(*)::int`,
      blocked: sql<number>`(count(*) filter (where ${payLines.status} = 'blocked'))::int`,
    })
    .from(payLines)
    .where(eq(payLines.runId, runId));
  return row ?? { lines: 0, blocked: 0 };
}

export interface StepChange {
  readonly status: PayRunStatus;
  readonly submittedBy?: string | null;
  readonly approvedBy?: string;
  readonly returnReason?: string | null;
}

export async function markStep(
  tx: TenantTransaction,
  run: Pick<PayRunRow, 'id' | 'rowVersion'>,
  change: StepChange,
  actorUserId: string,
): Promise<void> {
  await tx
    .update(payRuns)
    .set({
      ...change,
      updatedBy: actorUserId,
      updatedAt: sql`now()`,
      rowVersion: run.rowVersion + 1,
    })
    .where(eq(payRuns.id, run.id));
}

export async function runWorkers(tx: TenantTransaction, runId: string): Promise<string[]> {
  const rows = await tx
    .select({ workerId: payLines.workerId })
    .from(payLines)
    .where(eq(payLines.runId, runId));
  return rows.map((row) => row.workerId);
}
