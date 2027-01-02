/**
 * What every step of a decision does the same way: lock and read it, write it, keep its history
 * and its audit entry. Each runs in the caller's transaction.
 */
import { eq } from 'drizzle-orm';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import { clientDecisions, clientDecisionUpdates } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { notAllowed } from './decision.errors.js';
import type { Decision } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';
import type { DecisionService, DecisionTarget, DecisionWithParts } from './decision.service.js';

export interface StepDependencies {
  readonly decisions: Pick<DecisionService, 'visible' | 'withParts' | 'record'>;
  readonly repository: DecisionRepository;
  readonly clock: { now(): Date };
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

type Update = Partial<typeof clientDecisions.$inferInsert>;
export type UpdateKind = typeof clientDecisionUpdates.$inferInsert.kind;

export class DecisionSteps {
  constructor(private readonly dependencies: StepDependencies) {}

  async actorOf(tx: TenantTransaction, { caller, projectId }: DecisionTarget) {
    const [party] = await this.dependencies.repository.partiesOf(tx, projectId, caller.orgId);
    if (party === undefined) throw notAllowed();
    return {
      userId: caller.userId,
      organisationId: caller.orgId,
      participantId: party.participantId,
    };
  }

  async locked(
    tx: TenantTransaction,
    { projectId, access, id }: DecisionTarget,
    expectedRowVersion?: number,
  ): Promise<Decision> {
    await this.dependencies.repository.lock(tx, id);
    const decision = await this.dependencies.decisions.visible(tx, projectId, access, id);
    if (expectedRowVersion !== undefined && decision.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, decision.rowVersion);
    }
    return decision;
  }

  async write(
    tx: TenantTransaction,
    { caller }: DecisionTarget,
    id: string,
    set: Update,
  ): Promise<void> {
    await tx
      .update(clientDecisions)
      .set({ ...set, updatedBy: caller.userId, updatedAt: this.dependencies.clock.now() })
      .where(eq(clientDecisions.id, id));
  }

  async history(
    tx: TenantTransaction,
    { caller, projectId }: DecisionTarget,
    decision: Decision,
    kind: UpdateKind,
    words?: { readonly body: string; readonly lang: string },
  ): Promise<void> {
    await tx.insert(clientDecisionUpdates).values({
      tenantId: caller.tenantId,
      projectId,
      decisionId: decision.id,
      kind,
      ...words,
      orgId: caller.orgId,
      actorId: caller.userId,
      at: this.dependencies.clock.now(),
    });
  }

  async recorded(
    tx: TenantTransaction,
    target: DecisionTarget,
    before: Decision,
    action: string,
    reason?: string,
  ): Promise<DecisionWithParts> {
    const { decisions, logger } = this.dependencies;
    const { caller, projectId, access, id } = target;
    const saved = await decisions.visible(tx, projectId, access, id);
    await decisions.record(tx, caller, action, before, saved, reason);
    logger.info({ projectId, decisionId: id, status: saved.status }, action);
    return decisions.withParts(tx, saved);
  }
}
