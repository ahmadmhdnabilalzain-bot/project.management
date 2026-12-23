import { z } from 'zod';
import type { AuditWriter } from '../audit/audit-writer.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CRYPTO_ERROR_REASONS, CryptoError, KEY_DOES_NOT_OPEN } from './crypto.errors.js';
import { KEY_AUDIT_ACTIONS } from './key-events.js';
import { type KeyProof, KeyStoreCannotOpenDataError } from './key-proof.js';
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
  /** Also start a new key version for the person, when the lost key is their current one. */
  newVersion: z.boolean().default(false),
});

/** What one run changed: whether it marked the key, and the key version it made, if any. */
export interface KeyLossOutcome {
  readonly marked: boolean;
  readonly newKeyId: string | null;
}

/**
 * Marks the named key as lost, with its audit event in the same transaction. A wrong store opens
 * nothing, so every key would look lost to it: the canary must open first. The canary's own key is
 * never marked; it is planted again instead.
 *
 * With `newVersion` the person also gets a new current key, so that new values can be stored for
 * them (RULINGS §22). As in the API, no person key is made before the store has passed `proof`.
 * The new version comes after the mark has committed, so a refusal or a failure there leaves the
 * key marked and the same command can be run again.
 */
export async function markKeyLost(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'markLost' | 'replaceLost'>,
  canary: Pick<KeyCanary, 'check'>,
  audit: Pick<AuditWriter, 'record'>,
  input: z.infer<typeof lostKeyInput>,
  proof: Pick<KeyProof, 'ensure'>,
): Promise<KeyLossOutcome> {
  await requireOwnStore(holders, canary);
  const marked = await inHolderOfKey(holders, async (tx) => {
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
  if (!input.newVersion) return { marked, newKeyId: null };
  await requireProvenStore(proof);
  let made: string | null = null;
  await inHolderOfKey(holders, async (tx) => {
    const newKeyId = await keys.replaceLost(tx, input.keyId);
    if (newKeyId === null) return false;
    await audit.record(tx, {
      actorType: 'system',
      action: KEY_AUDIT_ACTIONS.lostKeyReplaced,
      recordType: 'person_data_key',
      recordId: input.keyId,
      after: { newKeyId },
    });
    made = newKeyId;
    return true;
  });
  return { marked, newKeyId: made };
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

/** The proof the API asks for before a new person key (ADR-0019 D5). */
async function requireProvenStore(proof: Pick<KeyProof, 'ensure'>): Promise<void> {
  try {
    await proof.ensure();
  } catch (error) {
    if (!(error instanceof CryptoError) && !(error instanceof KeyStoreCannotOpenDataError)) {
      throw error;
    }
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.keyStoreNotProven,
      'No new key version is made: the key store is not proven to open this installation’s data. ' +
        'A key already marked stays marked; run the same command again once the proof passes.',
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
