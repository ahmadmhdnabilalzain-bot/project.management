/**
 * Cost codes, budget and committed cost of the caller's company. Nothing here writes a shared row,
 * sends an event or puts an amount in the audit log, and a failed statement is logged without its
 * parameters.
 */
import {
  type Budget,
  BUDGET_LIST_MAX,
  type CostCode,
  type CreateCostCode,
  type PutCommitments,
  type UpdateCostCode,
} from '@pm/contracts';
import { and, asc, eq, ne, notInArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { contractsForParticipant, listContracts } from '../contracts/index.js';
import type { BudgetCaller, BudgetDecisions } from './budget.decisions.js';
import {
  budgetCodeTaken,
  budgetContractInvalid,
  budgetCurrencyMismatch,
  budgetFull,
  budgetNotFound,
  redactedBudgetError,
} from './budget.errors.js';
import {
  commitmentAllocation,
  COST_CODE_RECORD_TYPE,
  costBudget,
  costCode,
} from './persistence/schema.js';

export interface BudgetDependencies {
  readonly decisions: Pick<BudgetDecisions, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

interface ContractRef {
  readonly contractId: string;
  readonly reference: string;
  readonly title: string | null;
}

export class BudgetService {
  constructor(private readonly deps: BudgetDependencies) {}

  async read(tx: TenantTransaction, caller: BudgetCaller): Promise<Budget> {
    await this.deps.decisions.require(tx, caller, 'budget:view');
    const ownerOrgId = caller.principal.orgId;
    const ownCodes = and(
      eq(costCode.projectId, caller.projectId),
      eq(costCode.ownerOrgId, ownerOrgId),
    );
    const [header] = await tx
      .select({ currency: costBudget.currency })
      .from(costBudget)
      .where(
        and(eq(costBudget.projectId, caller.projectId), eq(costBudget.ownerOrgId, ownerOrgId)),
      );
    const codes = await tx.select().from(costCode).where(ownCodes).orderBy(asc(costCode.code));
    const allocations = await tx
      .select()
      .from(commitmentAllocation)
      .where(
        and(
          eq(commitmentAllocation.projectId, caller.projectId),
          eq(commitmentAllocation.ownerOrgId, ownerOrgId),
          ne(commitmentAllocation.amountMinor, 0n),
        ),
      );
    const contracts = new Map(
      (await listContracts(tx)).map((row) => [
        row.id,
        { contractId: row.id, reference: row.reference, title: row.title },
      ]),
    );

    const items = codes.map((stored): CostCode => {
      const lines = allocations
        .filter((row) => row.costCodeId === stored.id)
        .map((row) => ({
          ...referenceOf(contracts, row.contractId),
          amountMinor: Number(row.amountMinor),
        }))
        .sort((a, b) => a.reference.localeCompare(b.reference));
      const committedMinor = lines.reduce((sum, row) => sum + row.amountMinor, 0);
      const forecastMinor = stored.forecastMinor === null ? null : Number(stored.forecastMinor);
      return {
        id: stored.id,
        code: stored.code,
        name: stored.name,
        budgetMinor: Number(stored.budgetMinor),
        forecastMinor,
        committedMinor,
        toCompleteMinor: forecastMinor === null ? null : forecastMinor - committedMinor,
        allocations: lines,
        rowVersion: stored.rowVersion,
      };
    });
    const canEdit = this.deps.decisions.may(caller, 'budget:edit');
    return {
      currency: header?.currency ?? null,
      items,
      totals: totalsOf(items),
      canEdit,
      contractChoices: canEdit ? await this.commitable(tx, caller, contracts) : [],
    };
  }

  async create(
    tx: TenantTransaction,
    caller: BudgetCaller,
    input: CreateCostCode,
  ): Promise<string> {
    await this.deps.decisions.require(tx, caller, 'budget:edit');
    await this.openBudget(tx, caller, input.currency);
    const ownerOrgId = caller.principal.orgId;
    const [count] = await tx
      .select({ codes: sql<number>`count(*)::int` })
      .from(costCode)
      .where(and(eq(costCode.projectId, caller.projectId), eq(costCode.ownerOrgId, ownerOrgId)));
    if ((count?.codes ?? 0) >= BUDGET_LIST_MAX) throw budgetFull();

    const id = randomUUID();
    let inserted: readonly unknown[];
    try {
      inserted = await tx
        .insert(costCode)
        .values({
          id,
          tenantId: caller.principal.tenantId,
          projectId: caller.projectId,
          ownerOrgId,
          code: input.code,
          name: input.name,
          ...amountsOf(input),
          updatedBy: caller.principal.userId,
        })
        .onConflictDoNothing({
          target: [costCode.tenantId, costCode.projectId, costCode.ownerOrgId, costCode.code],
        })
        .returning({ id: costCode.id });
    } catch (error) {
      throw redactedBudgetError(error);
    }
    if (inserted.length === 0) throw budgetCodeTaken();
    await this.audit(tx, caller, 'budget.code_created', id);
    return id;
  }

  /** The new version. */
  async update(
    tx: TenantTransaction,
    caller: BudgetCaller,
    codeId: string,
    input: UpdateCostCode,
    expectedRowVersion: number,
  ): Promise<number> {
    await this.locked(tx, caller, codeId, expectedRowVersion);
    const [other] = await tx
      .select({ id: costCode.id })
      .from(costCode)
      .where(
        and(
          eq(costCode.projectId, caller.projectId),
          eq(costCode.ownerOrgId, caller.principal.orgId),
          eq(costCode.code, input.code),
          ne(costCode.id, codeId),
        ),
      );
    if (other !== undefined) throw budgetCodeTaken();
    try {
      await tx
        .update(costCode)
        .set({
          code: input.code,
          name: input.name,
          ...amountsOf(input),
          updatedBy: caller.principal.userId,
          updatedAt: this.deps.clock.now(),
        })
        .where(eq(costCode.id, codeId));
    } catch (error) {
      throw redactedBudgetError(error);
    }
    await this.audit(tx, caller, 'budget.code_changed', codeId);
    return expectedRowVersion + 1;
  }

  /** Replaces what is committed on the code. The new version of the code. */
  async commit(
    tx: TenantTransaction,
    caller: BudgetCaller,
    codeId: string,
    { allocations }: PutCommitments,
    expectedRowVersion: number,
  ): Promise<number> {
    await this.locked(tx, caller, codeId, expectedRowVersion);
    const employed = await this.employed(tx, caller);
    if (allocations.some((row) => !employed.has(row.contractId))) throw budgetContractInvalid();
    const named = allocations.map((row) => row.contractId);
    try {
      await tx
        .update(commitmentAllocation)
        .set({ amountMinor: 0n })
        .where(
          and(
            eq(commitmentAllocation.costCodeId, codeId),
            named.length === 0 ? undefined : notInArray(commitmentAllocation.contractId, named),
          ),
        );
      for (const row of allocations) {
        await tx
          .insert(commitmentAllocation)
          .values({
            costCodeId: codeId,
            contractId: row.contractId,
            tenantId: caller.principal.tenantId,
            projectId: caller.projectId,
            ownerOrgId: caller.principal.orgId,
            amountMinor: BigInt(row.amountMinor),
          })
          .onConflictDoUpdate({
            target: [commitmentAllocation.costCodeId, commitmentAllocation.contractId],
            set: { amountMinor: BigInt(row.amountMinor) },
          });
      }
      await tx
        .update(costCode)
        .set({ updatedBy: caller.principal.userId, updatedAt: this.deps.clock.now() })
        .where(eq(costCode.id, codeId));
    } catch (error) {
      throw redactedBudgetError(error);
    }
    await this.audit(tx, caller, 'budget.commitments_set', codeId);
    return expectedRowVersion + 1;
  }

  /**
   * The budget's row, made on the first code. The lock, held until the transaction ends, makes two
   * first codes agree on the currency and the limit of codes hold.
   */
  private async openBudget(
    tx: TenantTransaction,
    caller: BudgetCaller,
    currency: string,
  ): Promise<void> {
    const ownerOrgId = caller.principal.orgId;
    const lock = `pm.budget:${caller.projectId}:${ownerOrgId}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
    await tx
      .insert(costBudget)
      .values({
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        ownerOrgId,
        currency,
      })
      .onConflictDoNothing();
    const [stored] = await tx
      .select({ currency: costBudget.currency })
      .from(costBudget)
      .where(
        and(eq(costBudget.projectId, caller.projectId), eq(costBudget.ownerOrgId, ownerOrgId)),
      );
    if (stored?.currency !== currency) throw budgetCurrencyMismatch();
  }

  /** `404` for a code the company does not have; the row stays locked until the end. */
  private async locked(
    tx: TenantTransaction,
    caller: BudgetCaller,
    codeId: string,
    expectedRowVersion: number,
  ): Promise<void> {
    await this.deps.decisions.require(tx, caller, 'budget:edit');
    const [stored] = await tx
      .select({ rowVersion: costCode.rowVersion })
      .from(costCode)
      .where(
        and(
          eq(costCode.id, codeId),
          eq(costCode.projectId, caller.projectId),
          eq(costCode.ownerOrgId, caller.principal.orgId),
        ),
      )
      .for('update');
    if (stored === undefined) throw budgetNotFound();
    if (stored.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, stored.rowVersion);
    }
  }

  private async employed(
    tx: TenantTransaction,
    caller: BudgetCaller,
  ): Promise<ReadonlySet<string>> {
    const found = await contractsForParticipant(tx, {
      participantId: caller.participantId,
      role: 'employer',
    });
    if (found.status === 'none') return new Set();
    return new Set(found.status === 'one' ? [found.contractId] : found.contractIds);
  }

  private async commitable(
    tx: TenantTransaction,
    caller: BudgetCaller,
    contracts: ReadonlyMap<string, ContractRef>,
  ): Promise<ContractRef[]> {
    const employed = await this.employed(tx, caller);
    return [...employed]
      .map((id) => referenceOf(contracts, id))
      .sort((a, b) => a.reference.localeCompare(b.reference));
  }

  private async audit(
    tx: TenantTransaction,
    caller: BudgetCaller,
    action: string,
    recordId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: COST_CODE_RECORD_TYPE,
      recordId,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }
}

function amountsOf(input: UpdateCostCode) {
  return {
    budgetMinor: BigInt(input.budgetMinor),
    forecastMinor: input.forecastMinor === undefined ? null : BigInt(input.forecastMinor),
  };
}

function referenceOf(contracts: ReadonlyMap<string, ContractRef>, id: string): ContractRef {
  const found = contracts.get(id);
  if (found === undefined) throw new Error(`Contract ${id} is not in the register.`);
  return found;
}

function totalsOf(items: readonly CostCode[]): Budget['totals'] {
  const sum = (pick: (item: CostCode) => number) =>
    items.reduce((total, item) => total + pick(item), 0);
  return {
    budgetMinor: sum((item) => item.budgetMinor),
    committedMinor: sum((item) => item.committedMinor),
    forecastMinor: sum((item) => item.forecastMinor ?? 0),
    codesWithoutForecast: items.filter((item) => item.forecastMinor === null).length,
  };
}
