import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import type { ProjectStages } from '../../../platform/project-stages/project-stages.js';
import { requireIssuedForTender } from '../package/issued-documents.js';
import { packageIncomplete } from '../tendering.errors.js';
import type { Tender, TenderCaller } from '../tendering.model.js';
import type { TenderService } from '../tendering.service.js';
import { issueGaps } from './issue-rules.js';
import type { IssueRepository } from './issue.repository.js';
import type { TenderBaselines } from './tender-baselines.js';

const SERIES = 'TND';

export interface IssueServiceDependencies {
  readonly tenders: TenderService;
  readonly repository: IssueRepository;
  readonly baselines: TenderBaselines;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly stages: Pick<ProjectStages, 'advance'>;
}

/**
 * Issuing (design 5.1): the package is checked, frozen and numbered, and the owner's first tender
 * ends the design stage (guard G2), all in one transaction.
 */
export class IssueService {
  constructor(private readonly deps: IssueServiceDependencies) {}

  /** Also asked before a stored answer is replayed, when the tender is no longer a draft. */
  async assertMayIssue(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    await this.deps.tenders.requireReadable(tx, caller, tenderId, 'tender_package:issue');
  }

  async issue(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    expectedRowVersion: number,
  ): Promise<Tender> {
    const { tenders, repository } = this.deps;
    await tenders.lock(tx, tenderId);
    const draft = await tenders.requireEditable(
      tx,
      caller,
      tenderId,
      'tender_package:issue',
      'update',
    );
    const now = await repository.databaseNow(tx);
    const gaps = issueGaps(draft, await repository.contents(tx, tenderId), now);
    if (gaps.length > 0) throw packageIncomplete(gaps);
    const revisionIds = await repository.draftRevisionIds(tx, tenderId);
    const documents = await requireIssuedForTender(tx, revisionIds);
    const baselineSetIds = await this.deps.baselines.freeze(tx, {
      tenderId,
      drawingRevisionIds: revisionIds,
    });
    const { principal, projectId } = caller;
    const ref = await this.number(tx, draft, projectId);
    const issued = await tenders.write(tx, caller, tenderId, {
      expectedRowVersion,
      change: { status: 'issued', ref, issuedAt: now },
      action: 'tender.issued',
      changedFields: ['status'],
    });
    const hashes = new Map(documents.map((document) => [document.id, document.fileSha256]));
    await repository.writeIssue(
      tx,
      { tenantId: principal.tenantId, projectId, tenderId },
      { issuedBy: principal.userId, issuedAt: now, baselineSetIds },
      revisionIds.map((drawingRevisionId) => ({
        drawingRevisionId,
        fileSha256: hashes.get(drawingRevisionId) ?? null,
      })),
    );
    await this.endDesign(tx, caller, draft);
    return issued;
  }

  /**
   * A subcontract tender takes no number: one series per project would tell the next runner, by
   * the gap, that another company tendered (RULINGS §18).
   */
  private async number(
    tx: TenantTransaction,
    { kind }: Tender,
    projectId: string,
  ): Promise<string | null> {
    if (kind === 'subcontract') return null;
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId,
      series: SERIES,
    });
    return formatted;
  }

  private async endDesign(
    tx: TenantTransaction,
    { principal, projectId }: TenderCaller,
    { kind, id }: Tender,
  ): Promise<void> {
    if (kind === 'subcontract') return;
    await this.deps.stages.advance(tx, {
      tenantId: principal.tenantId,
      projectId,
      to: 'tender',
      evidence: { kind: 'tender', id },
      actorId: principal.userId,
    });
  }
}
