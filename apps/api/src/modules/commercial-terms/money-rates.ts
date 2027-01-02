/** The rates a contract states on a day, for the modules that compute money from them. */
import { eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractMoneyTerm } from './persistence/schema.js';
import { termsInForce } from './term-in-force.js';

export interface RetentionRates {
  readonly rateBp: number | null;
  readonly capBp: number | null;
}

/** Row security gives the terms to the money side of the contract only; anyone else reads none. */
export async function retentionInForce(
  tx: TenantTransaction,
  contractId: string,
  on: string,
): Promise<RetentionRates> {
  const rows = await tx
    .select()
    .from(contractMoneyTerm)
    .where(eq(contractMoneyTerm.contractId, contractId));
  const inForce = termsInForce(rows, on);
  return {
    rateBp: inForce.get('retention_rate')?.basisPoints ?? null,
    capBp: inForce.get('retention_cap_rate')?.basisPoints ?? null,
  };
}
