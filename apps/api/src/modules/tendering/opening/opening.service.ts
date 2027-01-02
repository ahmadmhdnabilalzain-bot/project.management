import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import type { AuthenticationLevel, StepUpCheck } from '../../../platform/authz/step-up.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { TenderCaller } from '../tendering.model.js';
import {
  openingAlreadyDone,
  openingNeedsReason,
  openingSetChanged,
  openingTooEarly,
  tenderForbidden,
  tenderNotFound,
} from '../tendering.errors.js';
import type { TenderService } from '../tendering.service.js';
import type { OpeningResponse, StartOpeningRequest } from './opening.contract.js';
import type { OpeningRepository, OpeningRow } from './opening.repository.js';
import type { TenderSeal } from './tender-seal.js';

/** Opening bids is a signature-grade act: a second factor, given in the last five minutes. */
const CONFIRMING: AuthenticationLevel = { minAcr: 'pm-mfa', maxAgeSeconds: 300 };
const PERMISSION = 'tender_bid:open';

export interface OpeningServiceDependencies {
  readonly tenders: TenderService;
  readonly repository: OpeningRepository;
  readonly stepUp: StepUpCheck;
  readonly audit: AuditWriter;
  readonly tenderSeal: TenderSeal;
  readonly moneyGuard: MoneyGuard;
}

/**
 * Starting and confirming the opening of a closed tender (design `tender.md` 4.6 steps 2 to 4).
 * The confirmation that completes the quorum opens the bids, through `TenderSeal`.
 */
export class OpeningService {
  constructor(private readonly deps: OpeningServiceDependencies) {}

  assertMayOpen(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    return this.deps.tenders.requireReadable(tx, caller, tenderId, PERMISSION);
  }

  async start(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    { envelopeKind, reason }: StartOpeningRequest,
  ): Promise<OpeningResponse> {
    const tender = await this.assertMayOpen(tx, caller, tenderId);
    const before = await this.deps.repository.find(tx, tenderId, { envelopeKind });
    if (before?.status === 'opened') throw openingAlreadyDone();
    if (reason !== undefined) this.deps.moneyGuard.checkAll({ reason });
    // The database refuses both too; these give the caller an answer it can act on.
    if (tender.status !== 'closed') throw openingTooEarly();
    if ((tender.envelopeMode === 'single') !== (envelopeKind === 'single')) {
      throw new RequestValidationError([
        { path: 'envelopeKind', message: 'This tender has no envelope of that kind.' },
      ]);
    }
    const { principal } = caller;
    const id = randomUUID();
    const started = await this.deps.repository.start(tx, this.place(caller, tenderId), {
      id,
      envelopeKind,
      requestedBy: principal.userId,
    });
    if (started) {
      await this.record(tx, caller, 'tender.opening_started', id, { tenderId, envelopeKind });
    }
    const opening = await this.require(tx, tenderId, { envelopeKind });
    if (reason !== undefined) {
      await this.deps.repository.setReason(tx, opening.id, reason);
      // The words stay on the opening; the audit row says who gave them.
      await this.record(tx, caller, 'tender.opening_reason_recorded', opening.id, { tenderId });
    }
    return this.view(tx, opening);
  }

  async get(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    openingId: string,
  ): Promise<OpeningResponse> {
    await this.assertMayOpen(tx, caller, tenderId);
    return this.view(tx, await this.require(tx, tenderId, { id: openingId }));
  }

  /** `401 STEP_UP_REQUIRED` without a fresh second factor, asked only of someone who may open. */
  async confirm(
    tx: TenantTransaction,
    caller: TenderCaller,
    { tenderId, openingId }: { tenderId: string; openingId: string },
    request: PrincipalRequest,
  ): Promise<OpeningResponse> {
    await this.assertMayOpen(tx, caller, tenderId);
    const opening = await this.require(tx, tenderId, { id: openingId });
    if (opening.status === 'opened') throw openingAlreadyDone();
    await this.deps.stepUp.require(request, CONFIRMING);
    const { principal, participantId } = caller;
    const [role] = await this.deps.repository.rolesOf(tx, tenderId, participantId);
    if (role === undefined) throw tenderForbidden();
    const added = await this.deps.repository.confirm(tx, this.place(caller, tenderId), {
      openingId,
      userId: principal.userId,
      participantId,
      role,
    });
    if (added) {
      await this.record(tx, caller, 'tender.opening_confirmed', openingId, { tenderId, role });
    }
    await this.openIfComplete(tx, caller, { tenderId, openingId });
    return this.view(tx, await this.require(tx, tenderId, { id: openingId }));
  }

  /** A refusal that more confirmations cannot cure throws, and takes this confirmation with it. */
  private async openIfComplete(
    tx: TenantTransaction,
    caller: TenderCaller,
    ids: { tenderId: string; openingId: string },
  ): Promise<void> {
    const outcome = await this.deps.tenderSeal.open(tx, caller.principal.userId, ids);
    if (outcome === 'opened') {
      await this.record(tx, caller, 'tender.opened', ids.openingId, { tenderId: ids.tenderId });
      return;
    }
    if (outcome === 'quorum') return;
    if (outcome === 'blocked') throw openingNeedsReason();
    if (outcome === 'changed') throw openingSetChanged();
    if (outcome === 'already') throw openingAlreadyDone();
    // `missing`, `too_early` and `not_qualified` were ruled out above: the database disagrees.
    throw new Error(`The opening was refused as "${outcome}".`);
  }

  private place({ principal, projectId }: TenderCaller, tenderId: string) {
    return { tenantId: principal.tenantId, projectId, tenderId };
  }

  private async require(
    tx: TenantTransaction,
    tenderId: string,
    by: Parameters<OpeningRepository['find']>[2],
  ): Promise<OpeningRow> {
    const opening = await this.deps.repository.find(tx, tenderId, by);
    if (opening === null) throw tenderNotFound();
    return opening;
  }

  private async view(tx: TenantTransaction, opening: OpeningRow): Promise<OpeningResponse> {
    const confirmations = await this.deps.repository.confirmations(tx, opening.id);
    return {
      id: opening.id,
      envelopeKind: opening.envelopeKind,
      status: opening.status,
      quorumRequired: opening.quorumRequired,
      confirmations: confirmations.map((one) => ({
        userId: one.userId,
        role: one.tenderPartyRole,
        confirmedAt: one.confirmedAt.toISOString(),
      })),
    };
  }

  private record(
    tx: TenantTransaction,
    { principal }: TenderCaller,
    action: string,
    openingId: string,
    after: Record<string, unknown>,
  ) {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'tender_opening',
      recordId: openingId,
      after,
    });
  }
}
