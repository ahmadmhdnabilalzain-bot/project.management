import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { bidSealed, tenderForbidden } from '../tendering.errors.js';
import type { TenderCaller } from '../tendering.model.js';
import type { TenderService } from '../tendering.service.js';
import { compareLine, normalisedTotal, rankBids } from './comparison-rules.js';
import type { ComparisonResponse } from './comparison.contract.js';
import type { ComparisonRepository } from './comparison.repository.js';
import type { NormalisationRepository } from './normalisation.repository.js';

export interface ComparisonServiceDependencies {
  readonly tenders: TenderService;
  readonly repository: ComparisonRepository;
  readonly normalisations: NormalisationRepository;
}

export class ComparisonService {
  constructor(private readonly deps: ComparisonServiceDependencies) {}

  async get(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
  ): Promise<ComparisonResponse> {
    const { tenders, repository } = this.deps;
    const tender = await tenders.requireReadable(tx, caller, tenderId, 'tender_price:view');
    // A two-envelope tender is `technical_opened` while its prices are still sealed.
    if (tender.status !== 'opened') throw bidSealed();

    // Row security withholds the prices from an evaluator; say so, rather than show no bids.
    if (!(await repository.isPriceSide(tx, tenderId, caller.participantId)))
      throw tenderForbidden();

    const opened = await repository.bids(tx, tenderId);
    const rates = await repository.rates(tx, tenderId);
    const qualifications = await repository.qualifications(tx, tenderId);
    const bill = await repository.bill(tx, tenderId);

    const adjustments = await this.deps.normalisations.list(tx, tenderId);
    const adjusted = opened.map((bid) => {
      const own = adjustments.filter((row) => row.bidId === bid.bidId);
      return { ...bid, own, normalisedMinor: normalisedTotal(bid.totalMinor, own) };
    });
    const ranks = new Map(
      rankBids(
        tender.evaluationMethod,
        adjusted.map((bid) => ({ ...bid, totalMinor: bid.normalisedMinor })),
      ).map((rank) => [rank.bidId, rank]),
    );
    return {
      currency: opened[0]?.currency ?? 'AED',
      method: tender.evaluationMethod,
      bids: adjusted.map((bid) => ({
        bidId: bid.bidId,
        serialNo: bid.serialNo,
        bidder: { orgId: bid.orgId, nameEn: bid.nameEn, nameAr: bid.nameAr },
        receivedAt: bid.receivedAt.toISOString(),
        totalMinor: bid.totalMinor.toString(),
        adjustments: bid.own.map((row) => ({
          id: row.id,
          kind: row.kind,
          amountMinor: row.amountMinor.toString(),
          note: row.note,
          itemId: row.itemId,
          createdAt: row.createdAt.toISOString(),
        })),
        normalisedTotalMinor: bid.normalisedMinor.toString(),
        aboveLowestMinor: ranks.get(bid.bidId)?.aboveLowestMinor ?? '0',
        rank: ranks.get(bid.bidId)?.rank ?? null,
        unpricedItemCount: bid.unpricedItemCount,
        bondStatus: bid.bondStatus,
        qualifications: qualifications
          .filter((row) => row.bidId === bid.bidId)
          .map((row) => row.body),
      })),
      lines: bill.map(({ id, position: _position, ...line }) => ({
        itemId: id,
        ...line,
        ...compareLine({ itemId: id, quantity: line.quantity }, opened, rates),
      })),
    };
  }
}
