/**
 * Another main contractor takes the programme over, once its owner is no longer one: removed or
 * replaced (design programme.md §4). What the programme holds stays as it is.
 */
import type { ProgrammeReceipt } from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ProgressRepository } from '../progress/progress.repository.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeRepository } from './programme.repository.js';
import type { ProgrammeCaller } from './programme.service.js';

export interface ProgrammeOwnerDeps {
  readonly repository: ProgrammeRepository;
  readonly participants: ProgressRepository;
  readonly audit: AuditWriter;
}

export interface OwnerChange {
  readonly projectId: string;
  readonly expectedVersion: number;
  readonly ownerOrgId: string;
}

export class ProgrammeOwnerService {
  constructor(private readonly deps: ProgrammeOwnerDeps) {}

  async change(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    { projectId, expectedVersion, ownerOrgId }: OwnerChange,
  ): Promise<ProgrammeReceipt> {
    const { repository, participants, audit } = this.deps;
    const row = await repository.find(tx, projectId, 'update');
    if (row === null) throw new ProgrammeError('notFound', 'The project has no programme.');
    assertRowVersionMatches(expectedVersion, row.rowVersion);
    const contractors = await participants.mainContractors(tx, projectId);
    if (contractors.includes(row.ownerOrgId)) {
      throw new ProgrammeError('ownerStands', 'The owner is still a main contractor.');
    }
    if (!contractors.includes(ownerOrgId)) {
      throw new ProgrammeError('referenceInvalid', 'Not a main contractor of the project.');
    }
    const rowVersion = row.rowVersion + 1;
    await repository.changeOwner(tx, projectId, ownerOrgId, rowVersion);
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'programme.owner_changed',
      recordType: 'programme',
      recordId: projectId,
      after: { projectId, from: row.ownerOrgId, to: ownerOrgId },
    });
    return { projectId, rowVersion, projectFinish: row.projectFinish };
  }
}
