import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import type { KeyHolders } from './key-holders.js';
import type { PersonKeyUpkeep } from './person-key-upkeep.js';
import { wrappingKeyIdOf } from './transit-key-port.js';

/** People handled per transaction: small, so locks are short and a failure loses little. */
const BATCH = 20;

/**
 * Moves one tenant's person data keys onto the latest version of the master key (ADR-0019 D5.3).
 * Safe to stop and run again. An erased person has no wrapped key, so nothing brings one back.
 * Returns how many keys moved.
 */
export async function rewrapPersonKeys(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'subjectsWrappedBy' | 'rewrap'>,
  latestVersion: number,
): Promise<number> {
  let moved = 0;
  for (const holder of await holders.list()) {
    for (let version = 1; version < latestVersion; version += 1) {
      moved += await rewrapHolderVersion(holders, keys, holder, wrappingKeyIdOf(version));
    }
  }
  return moved;
}

async function rewrapHolderVersion(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'subjectsWrappedBy' | 'rewrap'>,
  holder: string,
  wrappingKeyId: string,
): Promise<number> {
  let moved = 0;
  for (;;) {
    const batch = await holders.run(holder, async (tx) => {
      const subjects = await keys.subjectsWrappedBy(tx, wrappingKeyId, BATCH);
      let count = 0;
      for (const subject of subjects) {
        count += await keys.rewrap(tx, subject);
      }
      return { subjects, count };
    });
    moved += batch.count;
    if (batch.subjects.length === 0) return moved;
    // Nothing moved: the whole batch may have been erased meanwhile. Only a person still listed is stuck.
    if (batch.count === 0) {
      const still = await holders.run(holder, (tx) =>
        keys.subjectsWrappedBy(tx, wrappingKeyId, BATCH),
      );
      if (still.some((subject) => batch.subjects.includes(subject))) {
        throw new CryptoError(
          CRYPTO_ERROR_REASONS.storageInvariant,
          `Keys under ${wrappingKeyId} did not move; stopping.`,
        );
      }
    }
  }
}

/**
 * Writes the missing and the damaged escrow copies of one tenant's live keys. Returns how many
 * were written.
 */
export async function addEscrowCopies(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'subjects' | 'addEscrowCopies'>,
): Promise<number> {
  let written = 0;
  for (const holder of await holders.list()) {
    let after: string | null = null;
    for (;;) {
      const batch: { last: string | null; count: number } = await holders.run(
        holder,
        async (tx) => {
          const subjects = await keys.subjects(tx, after, BATCH);
          let count = 0;
          for (const subject of subjects) {
            count += await keys.addEscrowCopies(tx, subject);
          }
          return { last: subjects.at(-1) ?? null, count };
        },
      );
      written += batch.count;
      if (batch.last === null) break;
      after = batch.last;
    }
  }
  return written;
}
