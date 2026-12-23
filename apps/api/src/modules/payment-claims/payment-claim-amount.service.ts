/**
 * The claimed amount (L-062): the only code that reads or writes it. It is the raising
 * contractor's, so nothing here writes a shared row, sends an event or puts a value in the audit
 * log, which keeps hashes that a small amount could be guessed from.
 */
import type { PaymentClaimAmount, PaymentClaimAmountInput } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { ClaimCaller, ClaimDecisions } from './payment-claim.decisions.js';
import {
  claimAmountNotEntered,
  claimForbidden,
  claimNotFound,
  redactedAmountError,
} from './payment-claim.errors.js';
import * as repository from './payment-claim.repository.js';
import type { StoredClaim } from './payment-claim.repository.js';
import { paymentClaimAmount, PAYMENT_CLAIM_RECORD_TYPE } from './persistence/schema.js';

export interface PaymentClaimAmountDependencies {
  readonly decisions: Pick<ClaimDecisions, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class PaymentClaimAmountService {
  constructor(private readonly deps: PaymentClaimAmountDependencies) {}

  /**
   * Whether the caller may open the amount of a claim they can see: the same answer whether or not
   * one was entered. A claim their company does not hold is not found.
   */
  async mayOpen(tx: TenantTransaction, caller: ClaimCaller, claimId: string): Promise<boolean> {
    await this.deps.decisions.require(tx, caller, 'ipc:view');
    const claim = await repository.findClaim(tx, claimId);
    if (claim === undefined) throw claimNotFound();
    return this.owns(caller, claim) && this.deps.decisions.may(caller, 'ipc:view_amount');
  }

  /** In a transaction of its own, so that it stands although the request is then refused. */
  async recordRefusal(tx: TenantTransaction, caller: ClaimCaller, claimId: string): Promise<void> {
    await this.note(tx, caller, 'payment_claim.amount_refused', claimId);
  }

  async read(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
  ): Promise<PaymentClaimAmount> {
    const [stored] = await tx
      .select()
      .from(paymentClaimAmount)
      .where(eq(paymentClaimAmount.claimId, claimId));
    if (stored === undefined) throw claimAmountNotEntered();
    await this.note(tx, caller, 'payment_claim.amount_read', claimId);
    return {
      currency: stored.currency,
      amountMinor: Number(stored.amountMinor),
      rowVersion: stored.rowVersion,
    };
  }

  /** The new version. Without a version the amount must not exist yet. */
  async write(
    tx: TenantTransaction,
    caller: ClaimCaller,
    claimId: string,
    input: PaymentClaimAmountInput,
    expectedRowVersion: number | undefined,
  ): Promise<number> {
    const claim = await repository.findClaim(tx, claimId);
    if (claim === undefined) throw claimNotFound();
    if (!this.owns(caller, claim)) throw claimForbidden();
    await this.deps.decisions.require(tx, caller, 'ipc:edit');
    const [stored] = await tx
      .select({ rowVersion: paymentClaimAmount.rowVersion })
      .from(paymentClaimAmount)
      .where(eq(paymentClaimAmount.claimId, claimId))
      .for('update');
    if (stored?.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion ?? 0, stored?.rowVersion ?? 0);
    }
    const values = {
      currency: input.currency,
      amountMinor: BigInt(input.amountMinor),
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    };
    try {
      if (stored === undefined) {
        await tx.insert(paymentClaimAmount).values({
          claimId,
          tenantId: caller.principal.tenantId,
          projectId: caller.projectId,
          ownerOrgId: claim.ownerOrgId,
          ...values,
        });
      } else {
        await tx
          .update(paymentClaimAmount)
          .set(values)
          .where(eq(paymentClaimAmount.claimId, claimId));
      }
    } catch (error) {
      throw redactedAmountError(error);
    }
    await this.note(tx, caller, 'payment_claim.amount_set', claimId);
    return (stored?.rowVersion ?? 0) + 1;
  }

  private owns(caller: ClaimCaller, claim: StoredClaim): boolean {
    return claim.ownerOrgId === caller.principal.orgId;
  }

  /** No `before` and no `after` of the value: see above. */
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
}
