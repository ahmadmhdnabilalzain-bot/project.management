/**
 * The statements of the contract-date ledger. Dates, days and reasons only, so every participant of
 * the project may read them; row security is the filter.
 */
import type { ContractDateKind } from '@pm/contracts';
import { asc, eq, sql } from 'drizzle-orm';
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

export async function insertContractDate(
  tx: TenantTransaction,
  entry: typeof contractDateEntries.$inferInsert,
): Promise<void> {
  await tx.insert(contractDateEntries).values(entry);
}
