/** The record of what was done to a claim: its step and its audit entry. No amount is in either. */
import type { PaymentClaimStage, PaymentClaimStepKind } from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ClaimCaller } from './payment-claim.decisions.js';
import { paymentClaimStep, PAYMENT_CLAIM_RECORD_TYPE } from './persistence/schema.js';

export interface Move {
  readonly kind: PaymentClaimStepKind;
  readonly to: PaymentClaimStage;
  readonly dueOn: string | null;
  readonly paidOn: string | null;
  readonly note?: string | undefined;
  readonly correctsSeq?: number | undefined;
}

export async function writeStep(
  tx: TenantTransaction,
  caller: ClaimCaller,
  at: Date,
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
    at,
  });
}

export function noteClaim(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  caller: ClaimCaller,
  action: string,
  claimId: string,
): Promise<unknown> {
  return audit.record(tx, {
    actorType: 'user',
    actorId: caller.principal.userId,
    action,
    recordType: PAYMENT_CLAIM_RECORD_TYPE,
    recordId: claimId,
    after: { projectId: caller.projectId, participantId: caller.participantId },
  });
}
