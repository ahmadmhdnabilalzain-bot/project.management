/**
 * The statements of the contract-date ledger. Dates, days and reasons only, so every participant of
 * the project may read them; row security is the filter.
 */
import type { ContractDateKind } from '@pm/contracts';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractDateEntries } from './persistence/date-schema.js';

export type ContractDateRow = typeof contractDateEntries.$inferSelect & {
  readonly kind: ContractDateKind;
};

/** One appender at a time for a contract. The trigger takes the same lock before it checks. */
export async function lockContractDates(tx: TenantTransaction, contractId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`contract-dates:${contractId}`}, 0))`,
  );
}

/** The whole chain of a contract, first entry first. */
export async function contractDateRows(
  tx: TenantTransaction,
  contractId: string,
): Promise<ContractDateRow[]> {
  const rows = await tx
    .select()
    .from(contractDateEntries)
    .where(eq(contractDateEntries.contractId, contractId))
    .orderBy(asc(contractDateEntries.seq));
  return rows as ContractDateRow[];
}

/** The current completion date of each contract that has one. */
export async function completionDates(
  tx: TenantTransaction,
  contractIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (contractIds.length === 0) return new Map();
  const rows = await tx
    .selectDistinctOn([contractDateEntries.contractId], {
      contractId: contractDateEntries.contractId,
      date: contractDateEntries.dateAfter,
    })
    .from(contractDateEntries)
    .where(inArray(contractDateEntries.contractId, [...contractIds]))
    .orderBy(contractDateEntries.contractId, desc(contractDateEntries.seq));
  return new Map(rows.map((row) => [row.contractId, row.date]));
}

export async function insertContractDate(
  tx: TenantTransaction,
  entry: typeof contractDateEntries.$inferInsert,
): Promise<void> {
  await tx.insert(contractDateEntries).values(entry);
}
