import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { type BidderScope, leaveBidderRole } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import {
  bidChanged,
  bidDeadlinePassed,
  bidderNotEligible,
  bidIncomplete,
  bidNotSubmitted,
  bidSecurityMissing,
  documentInvalid,
  onlyCompanyAdministratorBids,
  tenderNotFound,
} from '../tendering.errors.js';
import { missingForSubmit, totalMinor, unknownReferences } from './bid-rules.js';
import type { BidSeal } from './bid-seal.js';
import {
  type BidContent,
  commercialEnvelopeSchema,
  type SaveBidDraftRequest,
  technicalEnvelopeSchema,
} from './bid.contract.js';
import type { BidRepository, OwnBid, OwnEnvelope, SealRow } from './bid.repository.js';
import type { BiddingRepository } from './bidding.repository.js';

export interface BidderCaller {
  readonly scope: BidderScope;
  readonly userId: string;
}

export interface SavedBid {
  readonly version: number;
  readonly ref: string | null;
  readonly status: OwnBid['status'];
  readonly submittedAt: string | Date | null;
  readonly receipt: string | null;
}

export interface BidServiceDeps {
  readonly database: Database;
  readonly repository: BidRepository;
  readonly tenders: BiddingRepository;
  readonly seal: BidSeal;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
}

type Package = NonNullable<Awaited<ReturnType<BiddingRepository['tender']>>>;

/** The newest version the company has saved, as stored. */
interface Latest {
  readonly version: number;
  readonly technical: OwnEnvelope;
  readonly commercial: OwnEnvelope;
}

function latestOf(newest: readonly OwnEnvelope[]): Latest | undefined {
  const version = newest[0]?.versionNo;
  const technical = newest.find((envelope) => envelope.kind === 'technical');
  const commercial = newest.find((envelope) => envelope.kind === 'commercial');
  return version === undefined || technical === undefined || commercial === undefined
    ? undefined
    : { version, technical, commercial };
}

/**
 * A company's work on its own bid (design `tender.md` 4.5), by its administrator. Content is
 * encrypted here, before the database sees it, and decrypted only for the company that wrote it.
 * The database decides under the tender's lock whether the bid is still taken. Nothing here logs
 * or audits a word of the content.
 */
export class BidService {
  constructor(private readonly deps: BidServiceDeps) {}

  async read(caller: BidderCaller) {
    return this.asBidder(caller, 'read', async (tx, tender) => {
      const { bid, latest } = await this.stored(tx, caller.scope);
      if (bid === undefined || latest === undefined) throw tenderNotFound();
      const content = await this.open(bid.id, latest);
      return {
        ...bid,
        version: latest.version,
        submittedVersion: await this.deps.repository.submittedVersion(tx, bid.id),
        ...content,
        totalMinor: totalMinor(content, tender.boqItems),
      };
    });
  }

  async saveDraft(caller: BidderCaller, request: SaveBidDraftRequest): Promise<SavedBid> {
    const { version, ...content } = request;
    return this.asBidder(caller, 'write', async (tx, tender) => {
      const unknown = unknownReferences(content, tender.boqItems, tender.criteria);
      if (unknown.length > 0) throw documentInvalid();
      const { bid, latest } = await this.stored(tx, caller.scope);
      if ((latest?.version ?? 0) !== version) throw bidChanged();
      const row = await this.sealVersion(tx, caller.scope, tender, {
        action: 'save_draft',
        bidId: bid?.id ?? randomUUID(),
        versionNo: version + 1,
        content,
      });
      return saved(row, version + 1);
    });
  }

  /**
   * Submits the saved version: it is checked whole, then sealed again as the submission. Asking
   * again for a version that already stands answers with the same receipt.
   */
  async submit(caller: BidderCaller, version: number): Promise<SavedBid> {
    return this.asBidder(caller, 'write', async (tx, tender) => {
      const { bid, latest } = await this.stored(tx, caller.scope);
      if (bid === undefined || latest?.version !== version) {
        throw bidChanged();
      }
      if (bid.status === 'submitted' && latest.technical.state === 'submitted') {
        return { ...bid, version };
      }
      const content = await this.open(bid.id, latest);
      this.assertSubmittable(content, tender);
      const row = await this.sealVersion(tx, caller.scope, tender, {
        action: 'submit',
        bidId: bid.id,
        versionNo: version + 1,
        content,
      });
      await this.record(tx, caller, 'bid.submitted', bid.id, { receipt: row.receipt });
      return saved(row, version + 1);
    });
  }

  async withdraw(caller: BidderCaller) {
    return this.asBidder(caller, 'write', async (tx) => {
      const row = await this.deps.repository.withdraw(tx);
      if (row === undefined) throw tenderNotFound();
      if (row.outcome === 'late') throw bidDeadlinePassed();
      if (row.bidId === null || row.ref === null || row.withdrawnAt === null) {
        throw bidNotSubmitted();
      }
      await this.record(tx, caller, 'bid.withdrawn', row.bidId, {});
      return { ref: row.ref, status: 'withdrawn' as const, withdrawnAt: row.withdrawnAt };
    });
  }

  /**
   * One bidder transaction over a tender the company reads. Who may work on its bid is asked only
   * then: somebody the tender is closed to hears that it does not exist, never that they lack a role.
   */
  private async asBidder<T>(
    caller: BidderCaller,
    use: 'read' | 'write',
    work: (tx: TenantTransaction, tender: Package) => Promise<T>,
  ): Promise<T> {
    const { scope, userId } = caller;
    const company = { tenantId: scope.tenantId, partyOrgId: scope.partyOrgId };
    const administrator = await this.deps.database.withScope(company, (tx) =>
      this.deps.tenders.isCompanyAdministrator(tx, userId, scope.partyOrgId),
    );
    return this.deps.database.withBidderScope(scope, async (tx) => {
      const tender = await this.deps.tenders.tender(tx, scope.tenderId);
      // A write by a company whose invitation lapsed unanswered is late, not unknown.
      const lapsed =
        tender === null && use === 'write' && (await this.deps.tenders.invitationLapsed(tx));
      if (tender === null && !lapsed) throw tenderNotFound();
      if (!administrator) throw onlyCompanyAdministratorBids();
      if (tender === null) throw bidDeadlinePassed();
      return work(tx, tender);
    });
  }

  private async stored(tx: TenantTransaction, scope: BidderScope) {
    const bid = await this.deps.repository.own(tx, scope.tenderId);
    const envelopes =
      bid === undefined ? [] : await this.deps.repository.latestEnvelopes(tx, bid.id);
    return { bid, latest: latestOf(envelopes) };
  }

  private assertSubmittable(content: BidContent, tender: Package): void {
    const missing = missingForSubmit(content, tender.boqItems, tender.criteria);
    if (missing.length > 0) throw bidIncomplete(missing);
    if (tender.tender.bidSecurityRequired && content.commercial.bidSecurity === undefined) {
      throw bidSecurityMissing();
    }
    // Evaluators read this text, and must not read a price in it (design 4.5).
    const { methodStatement, keyPeople } = content.technical;
    this.deps.moneyGuard.checkAll({
      'technical.methodStatement': methodStatement,
      'technical.keyPeople': keyPeople,
      ...Object.fromEntries(
        content.commercial.qualifications.map((text, index) => [
          `commercial.qualifications.${String(index)}`,
          text,
        ]),
      ),
    });
  }

  private async open(bidId: string, latest: Latest): Promise<BidContent> {
    const open = (envelope: OwnEnvelope) =>
      this.deps.seal.open(
        {
          tenderId: envelope.tenderId,
          bidId,
          kind: envelope.kind,
          versionNo: envelope.versionNo,
          issueNo: envelope.issueNo,
        },
        envelope,
      );
    const [technical, commercial] = await Promise.all([
      open(latest.technical),
      open(latest.commercial),
    ]);
    return {
      technical: technicalEnvelopeSchema.parse(technical),
      commercial: commercialEnvelopeSchema.parse(commercial),
    };
  }

  private async sealVersion(
    tx: TenantTransaction,
    scope: BidderScope,
    tender: Package,
    command: {
      readonly action: 'save_draft' | 'submit';
      readonly bidId: string;
      readonly versionNo: number;
      readonly content: BidContent;
    },
  ): Promise<SealRow> {
    const { action, bidId, versionNo, content } = command;
    // The issue of the package that was read, never a newer one: `seal_bid` answers that "stale".
    const issueNo = tender.issues.at(-1)?.issueNo ?? 0;
    const place = { tenderId: scope.tenderId, bidId, versionNo, issueNo };
    const row = await this.deps.repository.seal(tx, {
      action,
      bidId,
      versionNo,
      issueNo,
      technical: await this.deps.seal.seal({ ...place, kind: 'technical' }, content.technical),
      commercial: await this.deps.seal.seal({ ...place, kind: 'commercial' }, content.commercial),
    });
    if (row === undefined) throw tenderNotFound();
    if (row.outcome === 'late') throw bidDeadlinePassed();
    if (row.outcome === 'not_eligible') throw bidderNotEligible();
    if (row.outcome === 'stale') throw bidChanged();
    return row;
  }

  /** `pm_bidder` writes no audit event, so this leaves the role: call it last. */
  private async record(
    tx: TenantTransaction,
    { scope, userId }: BidderCaller,
    action: 'bid.submitted' | 'bid.withdrawn',
    bidId: string,
    after: Record<string, string | null>,
  ): Promise<void> {
    await leaveBidderRole(tx);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action,
      recordType: 'bid',
      recordId: bidId,
      after: { tenderId: scope.tenderId, partyOrgId: scope.partyOrgId, ...after },
      // Who has bid is secret until the opening releases the tender's rows.
      private: { toOrgId: scope.partyOrgId, releaseKey: scope.tenderId },
    });
  }
}

function saved(row: SealRow, version: number): SavedBid {
  return {
    version,
    ref: row.ref,
    status: row.bidStatus ?? 'draft',
    submittedAt: row.submittedAt,
    receipt: row.receipt,
  };
}
