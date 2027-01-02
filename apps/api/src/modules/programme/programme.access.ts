/** Which company may read a programme and which may write it (design programme.md §4 and §5). */
import type { ProgrammeActivity } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { isWholeProgrammeParty } from './party.queries.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeCaller } from './programme.service.js';

/** Only the company that started the programme writes it; to another it is not there. */
export function assertOwner(caller: ProgrammeCaller, ownerOrgId: string): void {
  if (caller.orgId !== ownerOrgId) {
    throw new ProgrammeError('notFound', 'The project has no programme.');
  }
}

/**
 * `owner` writes the programme. `reader`, a client or consultant party, reads it whole and writes
 * nothing. Everyone else gets `own`: its own company's rows and commitments, whatever its party, so
 * that a new kind of party is limited by default. Row security holds the same (`programme_company`).
 */
export type Reach = 'owner' | 'reader' | 'own';

export async function reachOf(
  tx: TenantTransaction,
  caller: ProgrammeCaller,
  projectId: string,
  ownerOrgId: string,
): Promise<Reach> {
  if (caller.orgId === ownerOrgId) return 'owner';
  const isReader = await isWholeProgrammeParty(tx, projectId, caller.orgId);
  return isReader ? 'reader' : 'own';
}

/** To a reader, whose role should never hold the right, a write is refused as not there. */
export function assertMayCommit(reach: Reach): void {
  if (reach === 'reader') throw new ProgrammeError('notFound', 'The project has no programme.');
}

/** Float and late dates are worked out over the whole network: they would tell of hidden work. */
export function seenBy(reach: Reach, activities: ProgrammeActivity[]): ProgrammeActivity[] {
  if (reach !== 'own') return activities;
  return activities.map((activity) => ({
    ...activity,
    lateStart: null,
    lateFinish: null,
    totalFloatDays: null,
    freeFloatDays: null,
  }));
}
