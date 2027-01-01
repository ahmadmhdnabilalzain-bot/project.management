/**
 * A record as every party of its contract reads it: the contract it stands under, how long it has
 * left and whether it ends too soon. Nothing here reads an amount.
 */
import type { SecurityStatus } from '@pm/contracts';
import { civilDate, daysBetween, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { completionDates, getContract } from '../contracts/index.js';
import type { SecurityRow, SecurityType, SharedFields } from './security-type.js';

type Presenting<Row extends SecurityRow, Output> = Pick<
  SecurityType<Row, { contractId: string }, Output & SharedFields, object, { rowVersion: number }>,
  'present' | 'requiredUntil'
>;

export async function present<Row extends SecurityRow, Output>(
  tx: TenantTransaction,
  type: Presenting<Row, Output>,
  rows: readonly Row[],
  now: Date,
): Promise<(Output & SharedFields)[]> {
  const contractIds = [...new Set(rows.map((row) => row.contractId))];
  const completion = await completionDates(tx, contractIds);
  const references = new Map<string, string>();
  // In turn: the transaction holds one connection.
  for (const contractId of contractIds) {
    references.set(contractId, (await getContract(tx, contractId))?.reference ?? '');
  }
  const today = dubaiDateOf(now);
  return rows.map((row) => {
    // The day the contract asks for, or else the day its works are now to be complete.
    const needed = type.requiredUntil(row) ?? completion.get(row.contractId);
    return type.present(row, {
      id: row.id,
      contractId: row.contractId,
      contractReference: references.get(row.contractId) ?? '',
      expiresOn: row.expiresOn,
      status: row.status as SecurityStatus,
      daysLeft: daysBetween(today, civilDate(row.expiresOn)),
      short: row.status === 'active' && needed !== undefined && row.expiresOn < needed,
      rowVersion: row.rowVersion,
    });
  });
}
