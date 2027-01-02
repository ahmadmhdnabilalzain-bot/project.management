/**
 * The extension of time record (design variations-and-deviations §6): draft, notice, basis,
 * submission, the consultant's figure and withdrawal. The decisions are the approval engine's;
 * `EotWorkflow` writes what they do to the claim.
 */
import type {
  CreateEotClaim,
  DetermineEotClaim,
  EditEotClaim,
  EotAction,
  EotClaimDetail,
  LinkEotVariation,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import type { ContractCaller } from '../../contracts/index.js';
import { contractOfContractor } from '../contracting-contractor.js';
import type { VariationDecisions } from '../variation.decisions.js';
import { changedValues, changesNotice } from './domain/history.js';
import { actionsOf, isEditable } from './domain/lifecycle.js';
import {
  basisRequired,
  claimForbidden,
  claimNotEditable,
  claimNotFound,
  daysInvalid,
  determinationInvalid,
  neutralCauseMismatch,
  noticeInFuture,
  noticeIncomplete,
  noticeKept,
  notUnderAssessment,
  staleClaim,
  unusableReference,
  weatherGroundNotConfigured,
} from './eot.errors.js';
import type { EotRecords } from './eot.records.js';
import type { EotRounds } from './eot.rounds.js';
import * as repository from './eot.repository.js';
import type { StoredClaim } from './eot.repository.js';
import { toClaimDetail } from './eot.views.js';

export interface EotServiceDependencies {
  readonly decisions: Pick<VariationDecisions, 'require' | 'may'>;
  readonly records: Pick<EotRecords, 'changed'>;
  readonly numbering: Pick<NumberingService, 'allocateContractNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly rounds: Pick<EotRounds, 'start' | 'openStep'>;
  readonly clock: Clock;
}

const SERIES = 'EOT';
const MAX_DAYS = 3650;

const PERMISSION_OF: Readonly<Record<EotAction, Permission>> = {
  edit: 'eot_claim:edit',
  submit: 'eot_claim:submit',
  withdraw: 'eot_claim:edit',
};

export class EotService {
  constructor(private readonly deps: EotServiceDependencies) {}

  /** `404` for a row the caller's company is not given. */
  async get(tx: TenantTransaction, caller: ContractCaller, id: string): Promise<EotClaimDetail> {
    await this.deps.decisions.require(tx, caller, 'eot_claim:view');
    const row = await repository.findClaim(tx, id);
    if (row === undefined) throw claimNotFound();
    return this.detail(tx, caller, row);
  }

  /** The contractor of a main contract drafts: its own company's row, private until shown. */
  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    input: CreateEotClaim,
  ): Promise<EotClaimDetail> {
    await this.deps.decisions.require(tx, caller, 'eot_claim:create');
    const { variationLinks, ...claim } = input;
    this.guardText(claim);
    assertDays(claim.daysClaimed);
    const contract = await contractOfContractor(tx, caller, claim.contractId, {
      noContract: claimNotFound,
      notContractor: claimForbidden,
      notMain: () => unusableReference('contractId'),
    });
    await this.assertUsable(tx, contract.id, variationLinks);
    const { principal, projectId, participantId } = caller;
    const row = await repository.insertClaim(tx, {
      ...claim,
      contractId: contract.id,
      tenantId: principal.tenantId,
      projectId,
      raisedByOrgId: principal.orgId,
      raisedByParticipantId: participantId,
      createdBy: principal.userId,
    });
    await repository.insertLinks(tx, this.linkRows(caller, row, variationLinks));
    await this.deps.records.changed(tx, caller, 'eot_claim.created', row);
    return this.detail(tx, caller, row);
  }

  /** Recording that a notice was served shows the claim to every party. */
  async edit(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    patch: EditEotClaim,
    ifMatch: number,
  ): Promise<EotClaimDetail> {
    const row = await this.lockOwn(tx, caller, id, 'edit');
    if (!isEditable(statusOf(row))) throw claimNotEditable();
    assertVersion(row, ifMatch);
    this.guardText(patch);
    assertDays(patch.daysClaimed);
    const change = given(patch);
    // A cause that is no longer neutral has no neutral cause left to name.
    if (patch.causeParty !== undefined && patch.causeParty !== 'neutral') {
      change.neutralCause ??= null;
    }
    const next = { ...row, ...change };
    if ((next.causeParty === 'neutral') !== (next.neutralCause !== null)) {
      throw neutralCauseMismatch();
    }
    if (row.noticeServedOn !== null && next.noticeServedOn === null) throw noticeKept();
    if (next.noticeServedOn !== null && (!next.noticeServedTo || !next.noticeClauseRef)) {
      throw noticeIncomplete();
    }
    if (patch.noticeServedOn != null && patch.noticeServedOn > dubaiDateOf(this.deps.clock.now())) {
      throw noticeInFuture();
    }
    const served = row.status === 'draft' && next.noticeServedOn !== null;
    const stored = await repository.updateClaim(
      tx,
      id,
      served ? { ...change, status: 'notice_served', sharedAt: this.deps.clock.now() } : change,
    );
    const history = changedValues(row, change);
    // A notice recorded, or a served one corrected.
    const noticed = served || (row.noticeServedOn !== null && changesNotice(history));
    const action = noticed ? 'eot_claim.notice_recorded' : 'eot_claim.updated';
    await this.deps.records.changed(tx, caller, action, stored, history);
    return this.detail(tx, caller, stored);
  }

  async linkVariation(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    link: LinkEotVariation,
    ifMatch: number,
  ): Promise<EotClaimDetail> {
    const row = await this.step(tx, caller, id, 'edit', ifMatch);
    await this.assertUsable(tx, row.contractId, [link]);
    const known = await repository.linksOf(tx, id);
    if (known.some(({ variationId }) => variationId === link.variationId)) {
      throw unusableReference('variationId');
    }
    await repository.insertLinks(tx, this.linkRows(caller, row, [link]));
    const stored = await repository.updateClaim(tx, id, {});
    await this.deps.records.changed(tx, caller, 'eot_claim.link_added', stored, {
      after: { variationId: link.variationId, relation: link.relation },
    });
    return this.detail(tx, caller, stored);
  }

  /** Numbers the claim, shows it and sends it to the consultant. Its basis must be readable by those who will judge it. */
  async submit(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    ifMatch: number,
  ): Promise<EotClaimDetail> {
    const row = await this.step(tx, caller, id, 'submit', ifMatch);
    if (row.daysClaimed === null) throw daysInvalid();
    // No contract offers weather as a ground until its approval policy can say so (R-EOT-7).
    if (row.neutralCause === 'weather') throw weatherGroundNotConfigured();
    const links = await repository.linksOf(tx, id);
    const named = await repository.variationsNamed(
      tx,
      links.map(({ variationId }) => variationId),
    );
    if (!named.some((one) => one.sharedAt !== null && one.status !== 'withdrawn')) {
      throw basisRequired();
    }
    // Numbered once, and before the audit entry, as the allocator asks.
    const ref =
      row.ref ??
      (
        await this.deps.numbering.allocateContractNumber(tx, {
          projectId: caller.projectId,
          contractId: row.contractId,
          series: SERIES,
        })
      ).formatted;
    const now = this.deps.clock.now();
    const stored = await repository.updateClaim(tx, id, {
      status: 'submitted',
      ref,
      // No policy lets the owner's acceptance be dropped yet, so it is asked for (fail closed).
      ownerAcceptanceRequired: true,
      sharedAt: row.sharedAt ?? now,
      submittedAt: now,
      // A new round is judged afresh.
      daysDetermined: null,
      decidedAt: null,
    });
    await this.deps.records.changed(tx, caller, 'eot_claim.submitted', stored, {
      before: { status: row.status },
      after: { status: stored.status, ref, daysClaimed: stored.daysClaimed },
    });
    return this.detail(tx, caller, await this.deps.rounds.start(tx, caller, stored));
  }

  /**
   * The consultant's figure, kept on the claim until it decides its step. Only a person that step
   * opened for states it.
   */
  async determine(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    { daysDetermined }: DetermineEotClaim,
    ifMatch: number,
  ): Promise<EotClaimDetail> {
    await this.deps.decisions.require(tx, caller, 'eot_claim:view');
    const seen = await repository.findClaim(tx, id);
    if (seen === undefined) throw claimNotFound();
    await this.deps.decisions.require(tx, caller, 'eot_claim:review');
    if (seen.status !== 'under_assessment') throw notUnderAssessment();
    if ((await this.deps.rounds.openStep(tx, caller, seen)) === null) throw claimForbidden();
    const row = await repository.findClaim(tx, id, { lock: true });
    if (row === undefined) throw claimForbidden();
    assertVersion(row, ifMatch);
    if (daysDetermined < 0 || daysDetermined > MAX_DAYS) throw determinationInvalid();
    const stored = await repository.updateClaim(tx, id, { daysDetermined });
    await this.deps.records.changed(tx, caller, 'eot_claim.determination_recorded', stored, {
      before: { daysDetermined: row.daysDetermined },
      after: { daysDetermined },
    });
    return this.detail(tx, caller, stored);
  }

  async withdraw(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    ifMatch: number,
  ): Promise<EotClaimDetail> {
    const row = await this.step(tx, caller, id, 'withdraw', ifMatch);
    const stored = await repository.updateClaim(tx, id, { status: 'withdrawn' });
    await this.deps.records.changed(tx, caller, 'eot_claim.withdrawn', stored, {
      before: { status: row.status },
      after: { status: stored.status },
    });
    return this.detail(tx, caller, stored);
  }

  /** `404` unless visible, `403` unless the caller's company raised it and the role allows. */
  private async lockOwn(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    action: EotAction,
  ): Promise<StoredClaim> {
    await this.deps.decisions.require(tx, caller, 'eot_claim:view');
    const seen = await repository.findClaim(tx, id);
    if (seen === undefined) throw claimNotFound();
    if (seen.raisedByOrgId !== caller.principal.orgId) throw claimForbidden();
    await this.deps.decisions.require(tx, caller, PERMISSION_OF[action]);
    const locked = await repository.findClaim(tx, id, { lock: true });
    // The policy lets only the contracting contractor lock: anyone else of the company is refused.
    if (locked === undefined) throw claimForbidden();
    return locked;
  }

  private async step(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    action: EotAction,
    ifMatch: number,
  ): Promise<StoredClaim> {
    const row = await this.lockOwn(tx, caller, id, action);
    assertVersion(row, ifMatch);
    if (!actionsOf(statusOf(row)).includes(action)) throw claimNotEditable();
    return row;
  }

  /** A basis is a variation of the same contract that the caller reads and nobody withdrew. */
  private async assertUsable(
    tx: TenantTransaction,
    contractId: string,
    links: readonly LinkEotVariation[],
  ): Promise<void> {
    if (links.length === 0) return;
    const named = await repository.variationsNamed(
      tx,
      links.map(({ variationId }) => variationId),
    );
    const usable = named.filter(
      (one) => one.contractId === contractId && one.status !== 'withdrawn',
    );
    if (usable.length !== links.length) throw unusableReference('variationId');
  }

  private linkRows(caller: ContractCaller, row: StoredClaim, links: readonly LinkEotVariation[]) {
    return links.map(({ variationId, relation }) => ({
      tenantId: row.tenantId,
      projectId: row.projectId,
      contractId: row.contractId,
      eotClaimId: row.id,
      variationId,
      relation,
      createdBy: caller.principal.userId,
    }));
  }

  /** Every party reads these words, so no price may be written in them. */
  private guardText(text: {
    readonly titleEn?: string | null | undefined;
    readonly titleAr?: string | null | undefined;
    readonly noticeClauseRef?: string | null | undefined;
    readonly entitlementClauseRef?: string | null | undefined;
    readonly climaticDataRef?: string | null | undefined;
  }): void {
    const { titleEn, titleAr, noticeClauseRef, entitlementClauseRef, climaticDataRef } = text;
    this.deps.moneyGuard.checkAll({
      titleEn,
      titleAr,
      noticeClauseRef,
      entitlementClauseRef,
      climaticDataRef,
    });
  }

  private async detail(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredClaim,
  ): Promise<EotClaimDetail> {
    const own = row.raisedByOrgId === caller.principal.orgId;
    return toClaimDetail(row, await repository.linksOf(tx, row.id), {
      mayAct: (action) => own && this.deps.decisions.may(caller, PERMISSION_OF[action]),
      openStep: await this.deps.rounds.openStep(tx, caller, row),
    });
  }
}

/** The fields the request names: an absent one stays as it is. */
const given = (patch: EditEotClaim): repository.ClaimChange =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));

const statusOf = (row: StoredClaim) => row.status as EotClaimDetail['status'];

function assertVersion(row: StoredClaim, ifMatch: number): void {
  if (row.rowVersion !== ifMatch) throw staleClaim();
}

function assertDays(days: number | null | undefined): void {
  if (days != null && (days < 1 || days > MAX_DAYS)) throw daysInvalid();
}
