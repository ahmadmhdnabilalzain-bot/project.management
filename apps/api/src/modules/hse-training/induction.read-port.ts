import { and, eq, inArray } from 'drizzle-orm';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { personInductionStates } from './training.schema.js';

export interface InductionStanding {
  /** `valid_until` is today or later, in the UAE. */
  readonly inducted: boolean;
  readonly validUntil: string | null;
}

/**
 * What another module may ask about inductions, in the caller's own transaction: only the workers
 * the caller's organisation holds are answered. A worker who is not in the answer is not known to
 * be inducted, so a check built on this fails closed.
 */
export async function inductionStandings(
  tx: TenantTransaction,
  projectId: string,
  workerIds: readonly string[],
  now: Date = new Date(),
): Promise<ReadonlyMap<string, InductionStanding>> {
  if (workerIds.length === 0) return new Map();
  const rows = await tx
    .select({
      workerId: personInductionStates.workerId,
      validUntil: personInductionStates.validUntil,
    })
    .from(personInductionStates)
    .where(
      and(
        eq(personInductionStates.projectId, projectId),
        inArray(personInductionStates.workerId, [...workerIds]),
      ),
    );
  const today = dubaiDateOf(now);
  // The stored `ok` was true on the day it was computed: the date is what holds today.
  return new Map(
    rows.map((row) => [
      row.workerId,
      { inducted: row.validUntil !== null && row.validUntil >= today, validUntil: row.validUntil },
    ]),
  );
}
