/**
 * A contract reference is typed or allocated from the `CTR` series. Allocation passes over every
 * number somebody typed, so that one typed `CTR-LHT-0002` never stops the automatic ones; the passed
 * number stays on the number register as issued. A typed reference does NOT go on that register: it
 * is shared by every series, and a typed `BLK-...` there would stop the blockers' numbering.
 */
import { CONTRACT_PROBLEM_CODES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { ContractError } from './contract-errors.js';

const CONTRACT_SERIES = 'CTR';
/** Allocated numbers passed over before giving up: far beyond any run of hand-typed ones. */
export const MAX_SKIPPED_NUMBERS = 500;

const referenceTaken = (message: string): ContractError =>
  new ContractError(CONTRACT_PROBLEM_CODES.contractReferenceTaken, 422, message);

/** Whether a contract of the project has this reference, in any letter case. */
async function inUse(tx: TenantTransaction, reference: string, except?: string): Promise<boolean> {
  const found = await tx.execute(sql`
    select 1 from contract
     where upper(reference) = upper(${reference}) and id is distinct from ${except ?? null}
     limit 1`);
  return found.rows.length > 0;
}

/**
 * Typed and allocated writers of one reference, in any letter case, take turns: the unique
 * constraint is on the raw text. Held until the transaction ends.
 */
async function lockReference(
  tx: TenantTransaction,
  projectId: string,
  reference: string,
): Promise<void> {
  await tx.execute(sql`
    select pg_advisory_xact_lock(
      hashtextextended('contract-reference:' || ${projectId} || ':' || upper(${reference}), 0))`);
}

/** Claims a typed reference for `contractId`, or refuses one another contract holds. */
export async function claimReference(
  tx: TenantTransaction,
  claim: { readonly projectId: string; readonly reference: string; readonly contractId: string },
): Promise<void> {
  const { projectId, reference, contractId } = claim;
  await lockReference(tx, projectId, reference);
  if (await inUse(tx, reference, contractId)) {
    throw referenceTaken('Another contract of this project already has this reference.');
  }
}

/** The next free number of the series, in the caller's transaction. */
export async function allocateReference(
  tx: TenantTransaction,
  numbering: Pick<NumberingService, 'allocateNumber'>,
  projectId: string,
): Promise<string> {
  for (let skipped = 0; skipped <= MAX_SKIPPED_NUMBERS; skipped += 1) {
    const request = { projectId, series: CONTRACT_SERIES };
    const { formatted } = await numbering.allocateNumber(tx, request);
    await lockReference(tx, projectId, formatted);
    if (!(await inUse(tx, formatted))) return formatted;
  }
  throw referenceTaken(
    `The next ${String(MAX_SKIPPED_NUMBERS)} automatic numbers are all in use. Type a reference for this contract.`,
  );
}
