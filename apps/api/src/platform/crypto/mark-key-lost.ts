import { z } from 'zod';
import type { AuditWriter } from '../audit/audit-writer.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CRYPTO_ERROR_REASONS, CryptoError, KEY_DOES_NOT_OPEN } from './crypto.errors.js';
import { KEY_AUDIT_ACTIONS } from './key-events.js';
import type { KeyHolders } from './key-holders.js';
import { CANARY_HOLDER, type KeyCanary } from './key-canary.js';
import { LOST_REASON_MAX } from './person-data-key.schema.js';
import type { PersonKeyUpkeep } from './person-key-upkeep.js';

export const lostKeyInput = z.object({
  keyId: z.uuid(),
  /** Why, for the next operator. Never a name. */
  reason: z.string().trim().min(1).max(LOST_REASON_MAX),
  /** No newer snapshot holds the master key version of this key, for example after a recovery. */
  versionGone: z.boolean().default(false),
});

/**
 * Marks the named key as lost, with its audit event in the same transaction. A wrong store opens
 * nothing, so every key would look lost to it: the canary must open first. The canary's own key is
 * never marked; it is planted again instead.
 */
export async function markKeyLost(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'markLost'>,
  canary: Pick<KeyCanary, 'check'>,
  audit: Pick<AuditWriter, 'record'>,
  input: z.infer<typeof lostKeyInput>,
): Promise<boolean> {
  await requireOwnStore(holders, canary);
  return inHolderOfKey(holders, async (tx) => {
    const { keyId, reason, versionGone } = input;
    if (!(await keys.markLost(tx, keyId, reason, { versionGone }))) return false;
    await audit.record(tx, {
      actorType: 'system',
      action: KEY_AUDIT_ACTIONS.keyMarkedLost,
      recordType: 'person_data_key',
      recordId: input.keyId,
      after: { reason, versionGone },
    });
    return true;
  });
}

/** Takes the lost mark off a key that opens, with its audit event. Needs no custodian. */
export async function unmarkKeyLost(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'unmarkLost'>,
  audit: Pick<AuditWriter, 'record'>,
  keyId: string,
): Promise<boolean> {
  return inHolderOfKey(holders, async (tx) => {
    if (!(await keys.unmarkLost(tx, keyId))) return false;
    await audit.record(tx, {
      actorType: 'system',
      action: KEY_AUDIT_ACTIONS.keyUnmarkedLost,
      recordType: 'person_data_key',
      recordId: keyId,
    });
    return true;
  });
}

async function requireOwnStore(
  holders: KeyHolders,
  canary: Pick<KeyCanary, 'check'>,
): Promise<void> {
  try {
    await holders.run(CANARY_HOLDER, (tx) => canary.check(tx));
  } catch (error) {
    if (!(error instanceof CryptoError) || !KEY_DOES_NOT_OPEN.has(error.reason)) throw error;
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.canaryDoesNotOpen,
      'The key canary does not open under this key store, so it may be the wrong store: nothing is marked.',
      { cause: error },
    );
  }
}

/** Keys are visible only in their holder's scope, so each holder is asked until one has it. */
async function inHolderOfKey(
  holders: KeyHolders,
  work: (tx: TenantTransaction) => Promise<boolean>,
): Promise<boolean> {
  for (const holder of await holders.list()) {
    if (holder !== CANARY_HOLDER && (await holders.run(holder, work))) return true;
  }
  return false;
}
