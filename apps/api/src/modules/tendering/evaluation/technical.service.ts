import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ComparisonRepository } from '../comparison/comparison.repository.js';
import {
  bidSealed,
  technicalReleaseDecided,
  tenderForbidden,
  tenderNotFound,
} from '../tendering.errors.js';
import type { TenderCaller } from '../tendering.model.js';
import type { TenderService } from '../tendering.service.js';
import type { TechnicalResponse, ReleaseRequest, ReleaseResult } from './technical.contract.js';
import type { TechnicalRepository } from './technical.repository.js';

const READ = 'tender_evaluation:view';
const RELEASE = 'tender_evaluation:review';

/** The statuses in which the technical content has been opened. */
const OPENED: readonly string[] = ['technical_opened', 'opened'];

export interface TechnicalServiceDependencies {
  readonly tenders: TenderService;
  readonly comparison: ComparisonRepository;
  readonly repository: TechnicalRepository;
  readonly audit: AuditWriter;
}

type Row = Awaited<ReturnType<TechnicalRepository['list']>>[number];

/** The price side reads the answers themselves; an evaluator the copy a clean release made. */
function answersOf(row: Row): TechnicalResponse['bids'][number]['answers'] {
  const source = row.answerBidId !== null ? row : row.released;
  // Every answer row has a list of pass or fail answers: without one there is nothing to read.
  if (source === null || source.passFail === null) return null;
  return {
    methodStatement: source.methodStatement,
    keyPeople: source.keyPeople,
    durationDays: source.durationDays,
    passFail: source.passFail as { criterionId: string; meets: boolean }[],
  };
}

export class TechnicalService {
  constructor(private readonly deps: TechnicalServiceDependencies) {}

  assertMayRelease(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    return this.deps.tenders.requireReadable(tx, caller, tenderId, RELEASE);
  }

  async get(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
  ): Promise<TechnicalResponse> {
    const tender = await this.deps.tenders.requireReadable(tx, caller, tenderId, READ);
    if (!OPENED.includes(tender.status)) throw bidSealed();
    const rows = await this.deps.repository.list(tx, tenderId);
    return {
      tenderId,
      bids: rows.map((row) => ({
        bidId: row.bidId,
        serialNo: row.serialNo,
        bidder: { orgId: row.orgId, nameEn: row.nameEn, nameAr: row.nameAr },
        release:
          row.priceFound === null || row.releasedAt === null
            ? null
            : { priceFound: row.priceFound, releasedAt: row.releasedAt.toISOString() },
        answers: answersOf(row),
      })),
    };
  }

  async release(
    tx: TenantTransaction,
    caller: TenderCaller,
    { tenderId, bidId }: { tenderId: string; bidId: string },
    { priceFound }: ReleaseRequest,
  ): Promise<ReleaseResult> {
    // Locked first, so two decisions on one bid cannot both find none taken.
    const tender = await this.deps.tenders.holdForWrite(tx, caller, tenderId, RELEASE);
    if (!OPENED.includes(tender.status)) throw bidSealed();
    const { comparison, repository, audit } = this.deps;
    if (!(await comparison.isPriceSide(tx, tenderId, caller.participantId))) {
      throw tenderForbidden();
    }
    const bid = await repository.find(tx, tenderId, bidId);
    if (bid === undefined) throw tenderNotFound();
    if (bid.priceFound !== null) throw technicalReleaseDecided();

    const { principal, participantId, projectId } = caller;
    await repository.release(tx, {
      tenantId: principal.tenantId,
      projectId,
      tenderId,
      bidId,
      bidderOrgId: bid.orgId,
      priceFound,
      releasedByParticipantId: participantId,
      releasedByUserId: principal.userId,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'tender.bid_technical_released',
      recordType: 'tender',
      recordId: tenderId,
      after: { bidId, priceFound },
    });
    return { bidId, priceFound };
  }
}
