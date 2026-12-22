import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { PersonDataKeys } from './person-data-keys.js';
import { wrappingKeyIdOf } from './transit-key-port.js';

/** People re-wrapped per transaction: small, so locks are short and a failure loses little. */
const BATCH = 100;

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
  for (let version = 1; version < latestVersion; version += 1) {
    for (;;) {
      const batch = await inTenant(async (tx) => {
        const subjects = await keys.subjectsWrappedBy(tx, wrappingKeyIdOf(version), BATCH);
        let count = 0;
        for (const subject of subjects) {
          count += await keys.rewrap(tx, subject);
        }
        return { people: subjects.length, count };
      });
      moved += batch.count;
      if (batch.people === 0) break;
      if (batch.count === 0) {
        throw new Error(`Keys under ${wrappingKeyIdOf(version)} did not move; stopping.`);
      }
    }
  }
  return moved;
}
