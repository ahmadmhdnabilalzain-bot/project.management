/**
 * The claim tracker (spec 05 section 5.0). A step needs the permission and the company's place on
 * the contract; row security decides which claims exist for a company at all. Nothing here reads or
 * writes an amount: that is `payment-claim-amount.service.ts`, and nothing of it comes back here.
 */
import { randomUUID } from 'node:crypto';
import type {
  CreatePaymentClaim,
  PaymentClaim,
  PaymentClaimActionInput,
  PaymentClaimDetail,
  PaymentClaimStage,
  PaymentClaimStepKind,
} from '@pm/contracts';
import { PAYMENT_CLAIM_LIST_MAX, paymentClaimSteppedV1 } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { WorkingCalendar } from '../../platform/calendar/working-calendar.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { CLAIM_STEPS, correctable, permissionOf } from './domain/claim-steps.js';
import { actionsFor, holds } from './payment-claim.actions.js';
import { dueOnWorkingDay } from './domain/due-dates.js';
import type { ClaimCaller, ClaimDecisions } from './payment-claim.decisions.js';
import {
  claimContractInvalid,
  claimDetailMissing,
  claimForbidden,
  claimHasNoEngineer,
  claimNotFound,
  claimNumberTaken,
  claimStepNotAllowed,
} from './payment-claim.errors.js';
import { describeClaims, describeClaimWithSteps } from './payment-claim.describe.js';
import { grantReaders } from './payment-claim.readers.js';
import * as repository from './payment-claim.repository.js';
import type { ContractOfClaim, StoredClaim } from './payment-claim.repository.js';
import { paymentClaim, paymentClaimStep, PAYMENT_CLAIM_RECORD_TYPE } from './persistence/schema.js';

export interface PaymentClaimDependencies {
  readonly decisions: ClaimDecisions;
  readonly grants: RecordGrantService;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly calendar: (tx: TenantTransaction) => Promise<WorkingCalendar>;
  readonly clock: Clock;
}

type Steps = Awaited<ReturnType<typeof repository.stepsOf>>;

interface Move {
  readonly kind: PaymentClaimStepKind;
  readonly to: PaymentClaimStage;
  readonly dueOn: string | null;
  readonly paidOn: string | null;
  readonly note?: string | undefined;
  readonly correctsSeq?: number | undefined;
}

export class PaymentClaimService {
  constructor(private readonly deps: PaymentClaimDependencies) {}

  async list(tx: TenantTransaction, caller: ClaimCaller): Promise<PaymentClaim[]> {
    await this.deps.decisions.require(tx, caller, 'ipc:view');
    const claims = await repository.listClaims(tx, PAYMENT_CLAIM_LIST_MAX);
    return describeClaims(tx, claims, this.deps.clock.now());
  }

  async get(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
  ): Promise<PaymentClaimDetail> {
    await this.deps.decisions.require(tx, caller, 'ipc:view');
    const claim = await repository.findClaim(tx, claimId);
    if (claim === undefined) throw claimNotFound();
    return this.detail(tx, caller, claim);
  }

  async create(
    tx: TenantTransaction,
    caller: ClaimCaller,
    input: CreatePaymentClaim,
  ): Promise<PaymentClaimDetail> {
    await this.deps.decisions.require(tx, caller, 'ipc:create');
    const orgId = caller.principal.orgId;
    const found = (await repository.contractsOf(tx, [input.contractId])).get(input.contractId);
    if (found?.kind !== 'main' || found.contractor?.organisationId !== orgId) {
      throw claimContractInvalid();
    }
    await repository.lockNumbering(tx, input.contractId);
    const numbers = await repository.claimNumbers(tx, input.contractId);
    const claimNo = input.claimNo ?? Math.max(0, ...numbers) + 1;
    if (numbers.includes(claimNo)) throw claimNumberTaken();

    const id = randomUUID();
    // Without `returning`: the row is not readable until its originator grant exists.
    await tx.insert(paymentClaim).values({
      id,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId: input.contractId,
      ownerOrgId: orgId,
      claimNo,
      periodFrom: input.periodFrom,
      periodTo: input.periodTo,
      createdBy: caller.principal.userId,
    });
    const actor = { userId: caller.principal.userId };
    await this.deps.grants.grant(tx, actor, {
      recordType: PAYMENT_CLAIM_RECORD_TYPE,
      recordId: id,
      orgId,
      grantRole: 'originator',
    });
    const readers = await repository.readersOfProject(tx, caller.projectId);
    await grantReaders(tx, this.deps.grants, actor, { id, ownerOrgId: orgId }, readers);
    await this.writeStep(tx, caller, id, 1, {
      kind: 'create',
      to: 'draft',
      dueOn: null,
      paidOn: null,
    });
    await this.note(tx, caller, 'payment_claim.created', id);
    const claim = await repository.findClaim(tx, id);
    if (claim === undefined) throw new Error(`Claim ${id} cannot be read back.`);
    return this.detail(tx, caller, claim);
  }

  /** One step, or the last one taken back, on the version the person saw. */
  async act(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
    input: PaymentClaimActionInput,
    expectedRowVersion: number,
  ): Promise<PaymentClaimDetail> {
    const claim = await this.lockSeen(tx, caller, claimId, expectedRowVersion);
    const contracts = await repository.contractsOf(tx, [claim.contractId]);
    const onContract = contracts.get(claim.contractId);
    const steps = await repository.stepsOf(tx, claimId);
    this.deps.moneyGuard.checkAll({ note: input.note });
    const move =
      input.action === 'correct'
        ? await this.correction(tx, caller, claim, steps, input)
        : await this.step(tx, caller, claim, onContract, input);
    return this.apply(tx, caller, claim, steps, move);
  }

  /** The contractor moves the due date, saying why, until the claim is paid. */
  async changeDue(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
    input: { readonly dueOn: string; readonly note: string },
    expectedRowVersion: number,
  ): Promise<PaymentClaimDetail> {
    const claim = await this.lockSeen(tx, caller, claimId, expectedRowVersion);
    await this.deps.decisions.require(tx, caller, 'ipc:submit');
    if (claim.ownerOrgId !== caller.principal.orgId) throw claimForbidden();
    // Before it is submitted there is no date, and once paid it no longer matters.
    if (claim.dueOn === null || claim.stage === 'paid') throw claimStepNotAllowed();
    this.deps.moneyGuard.checkAll({ note: input.note });
    const steps = await repository.stepsOf(tx, claimId);
    return this.apply(tx, caller, claim, steps, {
      kind: 'change_due',
      to: claim.stage as PaymentClaimStage,
      dueOn: dueOnWorkingDay(await this.deps.calendar(tx), input.dueOn),
      paidOn: claim.paidOn,
      note: input.note,
    });
  }

  private async lockSeen(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
    expectedRowVersion: number,
  ): Promise<StoredClaim> {
    await this.deps.decisions.require(tx, caller, 'ipc:view');
    // Locked first: of two people at one step, the second waits and then sees the first's version.
    const claim = await repository.findClaim(tx, claimId, { lock: true });
    if (claim === undefined) throw claimNotFound();
    if (claim.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, claim.rowVersion);
    }
    return claim;
  }

  private async step(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claim: StoredClaim,
    onContract: ContractOfClaim | undefined,
    input: PaymentClaimActionInput,
  ): Promise<Move> {
    if (input.action === 'correct') throw claimStepNotAllowed();
    const rule = CLAIM_STEPS[input.action];
    await this.deps.decisions.require(tx, caller, rule.permission);
    if (!holds(onContract, claim, rule.by, caller.principal.orgId)) throw claimForbidden();
    if (!rule.from.includes(claim.stage as PaymentClaimStage)) throw claimStepNotAllowed();
    if (rule.needs !== undefined && input[rule.needs] === undefined) {
      throw claimDetailMissing(rule.needs);
    }
    if (input.action === 'submit' && onContract?.engineers.length === 0) throw claimHasNoEngineer();
    const dueOn =
      input.action === 'submit' && input.dueOn !== undefined
        ? dueOnWorkingDay(await this.deps.calendar(tx), input.dueOn)
        : claim.dueOn;
    return {
      kind: input.action,
      to: rule.to,
      dueOn,
      paidOn: input.action === 'record_payment' ? (input.paidOn ?? null) : null,
      note: input.note,
    };
  }

  private async correction(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claim: StoredClaim,
    steps: Steps,
    input: PaymentClaimActionInput,
  ): Promise<Move> {
    const wrong = correctable(steps);
    const permission = wrong === undefined ? undefined : permissionOf(wrong.kind);
    if (wrong === undefined || permission === undefined || wrong.stageFrom === null) {
      throw claimStepNotAllowed();
    }
    await this.deps.decisions.require(tx, caller, permission);
    if (wrong.actorOrgId !== caller.principal.orgId) throw claimForbidden();
    if (input.note === undefined) throw claimDetailMissing('note');
    return {
      kind: 'correct',
      to: wrong.stageFrom as PaymentClaimStage,
      dueOn: claim.dueOn,
      paidOn: null,
      note: input.note,
      correctsSeq: wrong.seq,
    };
  }

  private async apply(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claim: StoredClaim,
    steps: Steps,
    move: Move,
  ): Promise<PaymentClaimDetail> {
    await tx
      .update(paymentClaim)
      .set({ stage: move.to, dueOn: move.dueOn, paidOn: move.paidOn })
      .where(eq(paymentClaim.id, claim.id));
    const seq = (steps.at(-1)?.seq ?? 0) + 1;
    await this.writeStep(tx, caller, claim.id, seq, move, claim.stage);
    await this.note(tx, caller, `payment_claim.${move.kind}`, claim.id);
    const after = await repository.findClaim(tx, claim.id);
    if (after === undefined) throw new Error(`Claim ${claim.id} cannot be read back.`);
    await this.deps.outbox.emit(tx, paymentClaimSteppedV1, {
      aggregateId: claim.id,
      aggregateVersion: after.rowVersion,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: {
        claim_id: claim.id,
        contractor_org_id: claim.ownerOrgId,
        kind: move.kind,
        stage: move.to,
      },
    });
    return this.detail(tx, caller, after);
  }

  private async writeStep(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
    seq: number,
    move: Move,
    stageFrom?: string,
  ): Promise<void> {
    await tx.insert(paymentClaimStep).values({
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      claimId,
      seq,
      kind: move.kind,
      stageFrom: stageFrom ?? null,
      stageTo: move.to,
      actorOrgId: caller.principal.orgId,
      actorUserId: caller.principal.userId,
      note: move.note ?? null,
      dueOn: move.dueOn,
      correctsSeq: move.correctsSeq ?? null,
      at: this.deps.clock.now(),
    });
  }

  private note(
    tx: TenantTransaction,
    caller: ClaimCaller,
    action: string,
    claimId: string,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: PAYMENT_CLAIM_RECORD_TYPE,
      recordId: claimId,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }

  private async detail(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claim: StoredClaim,
  ): Promise<PaymentClaimDetail> {
    const contracts = await repository.contractsOf(tx, [claim.contractId]);
    const steps = await repository.stepsOf(tx, claim.id);
    return {
      ...(await describeClaimWithSteps(tx, claim, steps, this.deps.clock.now())),
      actions: actionsFor(
        {
          orgId: caller.principal.orgId,
          may: (permission) => this.deps.decisions.may(caller, permission),
        },
        claim,
        contracts.get(claim.contractId),
        steps,
      ),
    };
  }
}
