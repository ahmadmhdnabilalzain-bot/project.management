/**
 * The rows of a pay run. The transaction is scoped to the employing company: row security shows it
 * its own rows only, and the explicit holder filter is there for the indexes and the reader.
 */
import type { RulePackPin } from '@pm/payroll';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { personRecords } from '../staff-documents/person.schema.js';
import { payLines, payRuns } from './payroll.schema.js';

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

export function linesOf(tx: TenantTransaction, runId: string): Promise<PayLineRow[]> {
  return tx
    .select()
    .from(payLines)
    .where(eq(payLines.runId, runId))
    .orderBy(asc(payLines.workerId));
}
