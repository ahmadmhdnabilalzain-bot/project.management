/**
 * The only statements that touch a figure. Each is refused by row security to anyone but the two
 * contracting parties, and a failure is reported without the statement that carried the figure.
 */
import type { ApprovalPolicyInput, VariationPriceInput } from '@pm/contracts';
import { asc, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../contracts/index.js';
import type { OwnerRulePolicy } from './domain/owner-rule.js';
import {
  contractApprovalPolicy,
  variationCommercial,
  variationCostEntry,
} from './persistence/schema.js';
import { redactedMoneyError } from './variation.errors.js';
import type { StoredVariation } from './variation.repository.js';

export type StoredPrice = typeof variationCommercial.$inferSelect;
export type StoredCostEntry = typeof variationCostEntry.$inferSelect;
export type StoredPolicy = typeof contractApprovalPolicy.$inferSelect;

const toBigint = (value: number | null): bigint | null => (value === null ? null : BigInt(value));

async function redacted<T>(statement: () => Promise<T>): Promise<T> {
  try {
    return await statement();
  } catch (error) {
    throw redactedMoneyError(error);
  }
}

interface Figure {
  readonly amountMinor: bigint;
  readonly currency: string;
}

export class VariationPriceStore {
  async find(
    tx: TenantTransaction,
    variationId: string,
    { lock = false } = {},
  ): Promise<StoredPrice | undefined> {
    const query = tx
      .select()
      .from(variationCommercial)
      .where(eq(variationCommercial.variationId, variationId));
    const [found] = lock ? await query.for('update') : await query;
    return found;
  }

  /** Inserts the first price or replaces it, counting its version up. */
  async save(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
    input: VariationPriceInput,
    current: StoredPrice | undefined,
  ): Promise<number> {
    const rowVersion = (current?.rowVersion ?? 0) + 1;
    const values = {
      currency: input.currency,
      estimatedMinor: toBigint(input.estimatedMinor),
      quotedMinor: toBigint(input.quotedMinor),
      valuationBasis: input.valuationBasis,
      justification: input.justification,
      updatedByParticipantId: caller.participantId,
      rowVersion,
    };
    await redacted(async () => {
      if (current === undefined) {
        await tx.insert(variationCommercial).values({
          ...values,
          tenantId: row.tenantId,
          projectId: row.projectId,
          contractId: row.contractId,
          variationId: row.id,
        });
      } else {
        await tx
          .update(variationCommercial)
          .set({ ...values, updatedAt: sql`now()` })
          .where(eq(variationCommercial.variationId, row.id));
      }
    });
    return rowVersion;
  }

  /** Each figure that is sent gets its own round; the first is the quotation, later ones revise it. */
  async appendQuotation(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
    figure: Figure,
  ): Promise<void> {
    // The estimate of an early warning is a ledger line too, and not a round.
    const entries = await this.entries(tx, row.id);
    const round = entries.filter((entry) => entry.kind !== 'estimate').length + 1;
    const kind = round === 1 ? 'quotation' : 'revised_quotation';
    await this.appendEntry(tx, caller, row, { ...figure, kind, cycleNo: round });
  }

  /** What the early warning said, kept as it was said. */
  async appendEstimate(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
    figure: Figure,
  ): Promise<void> {
    await this.appendEntry(tx, caller, row, { ...figure, kind: 'estimate', cycleNo: 1 });
  }

  private async appendEntry(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
    entry: Figure & {
      readonly kind: 'estimate' | 'quotation' | 'revised_quotation';
      readonly cycleNo: number;
    },
  ): Promise<void> {
    await redacted(() =>
      tx.insert(variationCostEntry).values({
        ...entry,
        tenantId: row.tenantId,
        projectId: row.projectId,
        contractId: row.contractId,
        variationId: row.id,
        enteredByParticipantId: caller.participantId,
      }),
    );
  }

  entries(tx: TenantTransaction, variationId: string): Promise<StoredCostEntry[]> {
    return tx
      .select()
      .from(variationCostEntry)
      .where(eq(variationCostEntry.variationId, variationId))
      .orderBy(asc(variationCostEntry.cycleNo), asc(variationCostEntry.enteredAt));
  }

  async storedPolicy(
    tx: TenantTransaction,
    contractId: string,
    { lock = false } = {},
  ): Promise<StoredPolicy | undefined> {
    const query = tx
      .select()
      .from(contractApprovalPolicy)
      .where(eq(contractApprovalPolicy.contractId, contractId));
    const [found] = lock ? await query.for('update') : await query;
    return found;
  }

  /** What the owner rule reads: `null` when none is set or the caller is not given it. */
  async policy(tx: TenantTransaction, contractId: string): Promise<OwnerRulePolicy | null> {
    const stored = await this.storedPolicy(tx, contractId);
    if (stored === undefined) return null;
    return {
      currency: stored.currency,
      engineerAuthorityMinor: stored.engineerAuthorityMinor,
      ownerReservedCauses: stored.ownerReservedCauses as OwnerRulePolicy['ownerReservedCauses'],
      ownerApprovalAlways: stored.ownerApprovalAlways,
    };
  }

  async savePolicy(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    input: ApprovalPolicyInput,
    current: StoredPolicy | undefined,
  ): Promise<number | undefined> {
    const rowVersion = (current?.rowVersion ?? 0) + 1;
    const values = {
      currency: input.currency,
      engineerAuthorityMinor: toBigint(input.engineerAuthorityMinor),
      ownerReservedCauses: [...input.ownerReservedCauses],
      ownerApprovalAlways: input.ownerApprovalAlways,
      setByParticipantId: caller.participantId,
      rowVersion,
    };
    return redacted(async () => {
      if (current === undefined) {
        // Two first entries race for one row: the second is told it has changed.
        const inserted = await tx
          .insert(contractApprovalPolicy)
          .values({
            ...values,
            tenantId: caller.principal.tenantId,
            projectId: caller.projectId,
            contractId,
          })
          .onConflictDoNothing()
          .returning({ contractId: contractApprovalPolicy.contractId });
        return inserted.length === 0 ? undefined : rowVersion;
      }
      await tx
        .update(contractApprovalPolicy)
        .set({ ...values, updatedAt: sql`now()` })
        .where(eq(contractApprovalPolicy.contractId, contractId));
      return rowVersion;
    });
  }
}
