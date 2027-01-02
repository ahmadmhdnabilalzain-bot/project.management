/** Which company may read a programme and which may write it (design programme.md §4 and §5). */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ProgressRepository } from '../progress/progress.repository.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeCaller } from './programme.service.js';

/** Only the company that started the programme writes it; to another it is not there. */
export function assertOwner(caller: ProgrammeCaller, ownerOrgId: string): void {
  if (caller.orgId !== ownerOrgId) {
    throw new ProgrammeError('notFound', 'The project has no programme.');
  }
}

/**
 * `own`: another main contractor, which reads its own company's rows only. The database holds that
 * (`programme_company`); this says what else to leave out: totals over rows it does not see.
 */
export async function reachOf(
  participants: Pick<ProgressRepository, 'mainContractors'>,
  tx: TenantTransaction,
  caller: ProgrammeCaller,
  projectId: string,
  ownerOrgId: string,
): Promise<'whole' | 'own'> {
  if (caller.orgId === ownerOrgId) return 'whole';
  const contractors = await participants.mainContractors(tx, projectId);
  return contractors.includes(caller.orgId) ? 'own' : 'whole';
}
