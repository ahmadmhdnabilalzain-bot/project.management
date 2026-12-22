import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { PersonDataKeys } from './person-data-keys.js';
import { wrappingKeyIdOf } from './transit-key-port.js';

/** People re-wrapped per transaction: small, so locks are short and a failure loses little. */
const BATCH = 20;

/**
 * Moves one tenant's person data keys onto the latest version of the master key (ADR-0019 D5.3).
 * Safe to stop and run again. An erased person has no wrapped key, so nothing brings one back.
 * Returns how many keys moved.
 */
export async function rewrapPersonKeys(
  inTenant: <Result>(run: (tx: TenantTransaction) => Promise<Result>) => Promise<Result>,
  keys: Pick<PersonDataKeys, 'subjectsWrappedBy' | 'rewrap'>,
  latestVersion: number,
): Promise<number> {
  let moved = 0;
  const listWrappedBy = (version: number) =>
    inTenant((tx) => keys.subjectsWrappedBy(tx, wrappingKeyIdOf(version), BATCH));
  for (let version = 1; version < latestVersion; version += 1) {
    for (;;) {
      const batch = await inTenant(async (tx) => {
        const subjects = await keys.subjectsWrappedBy(tx, wrappingKeyIdOf(version), BATCH);
        let count = 0;
        for (const subject of subjects) {
          count += await keys.rewrap(tx, subject);
        }
        return { subjects, count };
      });
      moved += batch.count;
      if (batch.subjects.length === 0) break;
      // Nothing moved: the whole batch may have been erased meanwhile. Only a person still listed is stuck.
      if (
        batch.count === 0 &&
        (await listWrappedBy(version)).some((subject) => batch.subjects.includes(subject))
      ) {
        throw new Error(`Keys under ${wrappingKeyIdOf(version)} did not move; stopping.`);
      }
    }
  }
  return moved;
}

/** Writes the missing escrow copies of one tenant's live keys. Returns how many were written. */
export async function addEscrowCopies(
  inTenant: <Result>(run: (tx: TenantTransaction) => Promise<Result>) => Promise<Result>,
  keys: Pick<PersonDataKeys, 'subjectsWithoutEscrow' | 'addEscrowCopies'>,
): Promise<number> {
  let written = 0;
  for (;;) {
    const batch = await inTenant(async (tx) => {
      const subjects = await keys.subjectsWithoutEscrow(tx, BATCH);
      let count = 0;
      for (const subject of subjects) {
        count += await keys.addEscrowCopies(tx, subject);
      }
      return { subjects, count };
    });
    written += batch.count;
    if (batch.subjects.length === 0) return written;
    // Nothing written: the batch may have been erased meanwhile. Only a person still listed is stuck.
    if (batch.count === 0) {
      const still = await inTenant((tx) => keys.subjectsWithoutEscrow(tx, BATCH));
      if (still.some((subject) => batch.subjects.includes(subject))) {
        throw new Error('Escrow copies could not be written; stopping.');
      }
    }
  }
}
