/**
 * The cost of a risk: the only code that reads or writes it. It belongs to the owning company, so
 * nothing here writes a shared row, sends an event or puts a value in the audit log, which keeps
 * hashes that a small amount could be guessed from.
 */
import type { RiskCost, RiskCostInput } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { riskCost, RISK_RECORD_TYPE } from './persistence/schema.js';
import type { RiskCaller, RiskDecisions } from './risk.decisions.js';
import {
  redactedCostError,
  riskClosed,
  riskCostNotEntered,
  riskNotFound,
} from './risk.errors.js';
import * as repository from './risk.repository.js';
import type { StoredRisk } from './risk.repository.js';

export interface RiskCostDependencies {
  readonly decisions: Pick<RiskDecisions, 'require'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class RiskCostService {
  constructor(private readonly deps: RiskCostDependencies) {}

  async read(tx: TenantTransaction, caller: RiskCaller, riskId: string): Promise<RiskCost> {
    await this.owned(tx, caller, riskId);
    const [stored] = await tx.select().from(riskCost).where(eq(riskCost.riskId, riskId));
    if (stored === undefined) throw riskCostNotEntered();
    return {
      currency: stored.currency,
      costImpactMinor: Number(stored.costImpactMinor),
      contingencyMinor: Number(stored.contingencyMinor),
      rowVersion: stored.rowVersion,
    };
  }

  /** The new version. Without a version the cost must not exist yet. */
  async write(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
    input: RiskCostInput,
    expectedRowVersion: number | undefined,
  ): Promise<number> {
    const owned = await this.owned(tx, caller, riskId);
    await this.deps.decisions.require(tx, caller, 'risk:edit');
    if (owned.status === 'closed') throw riskClosed();
    const [stored] = await tx
      .select({ rowVersion: riskCost.rowVersion })
      .from(riskCost)
      .where(eq(riskCost.riskId, riskId))
      .for('update');
    if (stored?.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion ?? 0, stored?.rowVersion ?? 0);
    }
    const values = {
      currency: input.currency,
      costImpactMinor: BigInt(input.costImpactMinor),
      contingencyMinor: BigInt(input.contingencyMinor),
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    };
    try {
      if (stored === undefined) {
        await tx.insert(riskCost).values({
          riskId,
          tenantId: caller.principal.tenantId,
          projectId: caller.projectId,
          ownerOrgId: owned.ownerOrgId,
          ...values,
        });
      } else {
        await tx.update(riskCost).set(values).where(eq(riskCost.riskId, riskId));
      }
    } catch (error) {
      throw redactedCostError(error);
    }
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: 'risk.cost_set',
      recordType: RISK_RECORD_TYPE,
      recordId: riskId,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
    return (stored?.rowVersion ?? 0) + 1;
  }

  /** `404` for a risk the company does not see, and for one that another company owns. */
  private async owned(
    tx: TenantTransaction,
    caller: RiskCaller,
    riskId: string,
  ): Promise<StoredRisk> {
    await this.deps.decisions.require(tx, caller, 'risk:view');
    const stored = await repository.findRisk(tx, riskId);
    if (stored?.ownerOrgId !== caller.principal.orgId) throw riskNotFound();
    return stored;
  }
}
