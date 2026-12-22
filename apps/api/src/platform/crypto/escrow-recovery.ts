import { asc, isNull } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { EscrowPrivateKey } from './escrow.js';
import { personDataKey } from './person-data-key.schema.js';
import type { PersonDataKeys } from './person-data-keys.js';

/**
 * Puts one tenant's person keys under a new key store after the old one is lost (ADR-0019 D5.4).
 * All in one transaction: either every live key is recovered, or nothing changes. Returns how many.
 */
export async function recoverFromEscrow(
  tx: TenantTransaction,
  keys: Pick<PersonDataKeys, 'recover'>,
  escrowKey: EscrowPrivateKey,
): Promise<number> {
  const rows = await tx
    .selectDistinct({ subjectId: personDataKey.subjectId })
    .from(personDataKey)
    .where(isNull(personDataKey.destroyedAt))
    .orderBy(asc(personDataKey.subjectId));
  let recovered = 0;
  for (const { subjectId } of rows) {
    recovered += await keys.recover(tx, subjectId, escrowKey);
  }
  return recovered;
}
