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

/** A consultant or the developer reads it; a main contractor that does not own it may not. */
export async function assertNotAnotherContractor(
  participants: Pick<ProgressRepository, 'mainContractors'>,
  tx: TenantTransaction,
  caller: ProgrammeCaller,
  projectId: string,
  ownerOrgId: string,
): Promise<void> {
  if (caller.orgId === ownerOrgId) return;
  const contractors = await participants.mainContractors(tx, projectId);
  if (contractors.includes(caller.orgId)) {
    throw new ProgrammeError('ofAnotherContractor', 'Another main contractor keeps it.');
  }
}
