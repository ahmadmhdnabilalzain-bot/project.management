/**
 * The CON side: what a contract is worth. Row security decides who reads and writes it, so a
 * participant off the money side gets `null` and cannot tell a hidden value from a missing one.
 * Amounts never go into an event, a log or an error (RULINGS §6).
 */
import { and, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  contractForbidden,
  contractNotFound,
  staleContractValue,
  toContractError,
  ContractError,
  invalidContractValue,
  redactedDatabaseError,
} from './contract-errors.js';
import { MONEY_SIDE_ROLES, MONEY_WRITER_ROLE } from './contract-values.js';
import { getContract } from './contracts.repository.js';
import { contractCommercial, contractParty } from './persistence/schema.js';

export interface ContractValue {
  readonly currency: string;
  readonly contractSumMinor: bigint;
  readonly contractSumAedMinor: bigint;
}

export interface StoredContractValue extends ContractValue {
  readonly rowVersion: number;
}

const currentParticipant = sql<string>`nullif(current_setting('app.participant_id', true), '')::uuid`;

export async function getContractValue(
  tx: TenantTransaction,
  contractId: string,
): Promise<StoredContractValue | null> {
  const [row] = await tx
    .select({
      currency: contractCommercial.currency,
      contractSumMinor: contractCommercial.contractSumMinor,
      contractSumAedMinor: contractCommercial.contractSumAedMinor,
      rowVersion: contractCommercial.rowVersion,
    })
    .from(contractCommercial)
    .where(eq(contractCommercial.contractId, contractId));
  return row ?? null;
}

const CURRENCY = /^[A-Z]{3}$/;
/** The largest value of a `bigint` column. */
const MAX_MINOR = 2n ** 63n - 1n;

/** Refuses what the columns would refuse, before the database sees an amount. */
function assertStorable({ currency, contractSumMinor, contractSumAedMinor }: ContractValue): void {
  const fits = [contractSumMinor, contractSumAedMinor].every(
    (amount) => amount >= 0n && amount <= MAX_MINOR,
  );
  if (!CURRENCY.test(currency) || !fits) {
    throw invalidContractValue();
  }
}

/** Refuses a caller who is not on the money side (404) or does not record the value (403). */
async function assertValueWriter(tx: TenantTransaction, contractId: string): Promise<void> {
  const rows = await tx
    .select({ role: contractParty.role })
    .from(contractParty)
    .where(
      and(
        eq(contractParty.contractId, contractId),
        eq(contractParty.participantId, currentParticipant),
      ),
    );
  const held = new Set(rows.map((row) => row.role));
  if (!MONEY_SIDE_ROLES.some((role) => held.has(role))) {
    throw contractNotFound();
  }
  if (!held.has(MONEY_WRITER_ROLE)) {
    throw contractForbidden();
  }
  // The policy refuses a suspended employer too; asking first tells them apart from a stale version.
  const active = await tx.execute(
    sql`select 1 from participants where id = ${currentParticipant} and status = 'active'`,
  );
  if (active.rows.length === 0) {
    throw contractForbidden();
  }
}

/**
 * Records the value of a contract (no `ifMatch`) or changes it (`ifMatch` is the version read).
 * The caller writes the audit event in the same transaction.
 */
export async function setContractValue(
  tx: TenantTransaction,
  contractId: string,
  value: ContractValue,
  ifMatch?: number,
): Promise<StoredContractValue> {
  await assertValueWriter(tx, contractId);
  assertStorable(value);
  const header = await getContract(tx, contractId);
  if (header === null) {
    throw contractNotFound();
  }
  try {
    if (ifMatch === undefined) {
      const inserted = await tx
        .insert(contractCommercial)
        .values({
          ...value,
          tenantId: sql`nullif(current_setting('app.tenant_id', true), '')::uuid`,
          projectId: header.projectId,
          contractId,
          setByParticipantId: currentParticipant,
        })
        .onConflictDoNothing()
        .returning({ rowVersion: contractCommercial.rowVersion });
      return stored(value, inserted[0]?.rowVersion);
    }
    const updated = await tx
      .update(contractCommercial)
      .set({
        ...value,
        setByParticipantId: currentParticipant,
        rowVersion: ifMatch + 1,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(contractCommercial.contractId, contractId),
          eq(contractCommercial.rowVersion, ifMatch),
        ),
      )
      .returning({ rowVersion: contractCommercial.rowVersion });
    return stored(value, updated[0]?.rowVersion);
  } catch (error) {
    if (error instanceof ContractError) {
      throw error;
    }
    throw toContractError(error) ?? redactedDatabaseError(error);
  }
}

/** No row written means someone else recorded or changed the value first. */
function stored(value: ContractValue, rowVersion: number | undefined): StoredContractValue {
  if (rowVersion === undefined) {
    throw staleContractValue();
  }
  return { ...value, rowVersion };
}
