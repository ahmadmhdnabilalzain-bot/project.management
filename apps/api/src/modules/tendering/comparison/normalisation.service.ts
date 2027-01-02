import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { bidSealed, tenderForbidden, tenderNotFound } from '../tendering.errors.js';
import type { TenderCaller } from '../tendering.model.js';
import type { TenderService } from '../tendering.service.js';
import { normalisedTotal } from './comparison-rules.js';
import type { ComparisonRepository } from './comparison.repository.js';
import type { AddNormalisationRequest, NormalisationCreated } from './normalisation.contract.js';
import type { NormalisationRepository } from './normalisation.repository.js';

const PERMISSION = 'tender_price:edit';

export interface NormalisationServiceDependencies {
  readonly tenders: TenderService;
  readonly comparison: ComparisonRepository;
  readonly repository: NormalisationRepository;
  readonly audit: AuditWriter;
}

export class NormalisationService {
  constructor(private readonly deps: NormalisationServiceDependencies) {}

  assertMayAdjust(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    return this.deps.tenders.requireReadable(tx, caller, tenderId, PERMISSION);
  }

  async add(
    tx: TenantTransaction,
    caller: TenderCaller,
    { tenderId, bidId }: { tenderId: string; bidId: string },
    { kind, amountMinor, note, itemId }: AddNormalisationRequest,
  ): Promise<NormalisationCreated> {
    // Locked first, so two adjustments cannot together take a total below zero.
    const tender = await this.deps.tenders.holdForWrite(tx, caller, tenderId, PERMISSION);
    if (tender.status !== 'opened') throw bidSealed();
    const { comparison, repository, audit } = this.deps;
    if (!(await comparison.isPriceSide(tx, tenderId, caller.participantId))) {
      throw tenderForbidden();
    }
    const bid = (await comparison.bids(tx, tenderId)).find((opened) => opened.bidId === bidId);
    if (bid === undefined) throw tenderNotFound();
    if (itemId !== undefined) {
      const bill = await comparison.bill(tx, tenderId);
      if (!bill.some((line) => line.id === itemId)) {
        throw invalid('itemId', 'This tender has no such line.');
      }
    }
    const amount = BigInt(amountMinor);
    const before = (await repository.list(tx, tenderId)).filter((row) => row.bidId === bidId);
    if (normalisedTotal(bid.totalMinor, [...before, { amountMinor: amount }]) < 0n) {
      throw invalid('amountMinor', 'The adjusted total cannot be less than zero.');
    }

    const id = randomUUID();
    const { principal, participantId, projectId } = caller;
    await repository.insert(tx, {
      id,
      tenantId: principal.tenantId,
      projectId,
      tenderId,
      bidId,
      bidderOrgId: bid.orgId,
      itemId: itemId ?? null,
      kind,
      amountMinor: amount,
      note,
      enteredByParticipantId: participantId,
      enteredByUserId: principal.userId,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'tender.bid_normalised',
      recordType: 'tender',
      recordId: tenderId,
      // Identifiers only: the audit log is read more widely than prices.
      after: { normalisationId: id, bidId, kind },
    });
    return { id };
  }
}

const invalid = (path: string, message: string) => new RequestValidationError([{ path, message }]);
