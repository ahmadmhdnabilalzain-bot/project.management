import { PROJECT_STAGES, type ProjectStage } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../audit/audit-writer.js';
import {
  projectStageTransitions,
  type StageReasonCode,
} from '../database/schema/project-stage-transitions.js';
import { projects } from '../database/schema/projects.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { MoneyGuard } from '../money-guard/index.js';
import { ProjectStageMoveError } from './project-stage-move.error.js';

/** The record that met the guard, for example the issued tender or the signed contract. */
export interface StageEvidence {
  readonly kind: string;
  readonly id: string;
}

export interface StageMove {
  readonly tenantId: string;
  readonly projectId: string;
  readonly evidence: StageEvidence;
  /** Null when the platform moves the stage itself. */
  readonly actorId: string | null;
}

/**
 * The one writer of a project's stage (tender design section 2.1). The module that owns a guard
 * calls it in the same transaction as the record that meets the guard, with the transaction
 * scoped to the project. The database refuses every other way of changing the stage.
 */
export class ProjectStages {
  constructor(
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly money: Pick<MoneyGuard, 'check'>,
  ) {}

  /**
   * Moves the project forward to `to`. Returns false, and writes nothing, when it is already
   * there or further: a later tender or contract meets a guard again and must not fail.
   */
  async advance(tx: TenantTransaction, move: StageMove & { to: ProjectStage }): Promise<boolean> {
    const current = await this.lockStage(tx, move);
    const distance = PROJECT_STAGES.indexOf(move.to) - PROJECT_STAGES.indexOf(current);
    if (distance <= 0) {
      return false;
    }
    if (distance > 1) {
      throw new ProjectStageMoveError(current, move.to);
    }
    await this.write(tx, move, current, move.to, 'guard_met', null);
    return true;
  }

  /** Back from `tender` to `design`, the only way back. The caller checks no tender is issued. */
  async reopenDesign(tx: TenantTransaction, move: StageMove & { reason: string }): Promise<void> {
    this.money.check('reason', move.reason);
    const current = await this.lockStage(tx, move);
    if (current !== 'tender') {
      throw new ProjectStageMoveError(current, 'design');
    }
    await this.write(tx, move, current, 'design', 'reopened', move.reason);
  }

  private async lockStage(tx: TenantTransaction, move: StageMove): Promise<ProjectStage> {
    const [project] = await tx
      .select({ stage: projects.stage })
      .from(projects)
      .where(and(eq(projects.tenantId, move.tenantId), eq(projects.id, move.projectId)))
      .for('update');
    if (project === undefined) {
      throw new Error(`Project ${move.projectId} is not visible in this transaction.`);
    }
    return project.stage;
  }

  private async write(
    tx: TenantTransaction,
    move: StageMove,
    from: ProjectStage,
    to: ProjectStage,
    reasonCode: StageReasonCode,
    reason: string | null,
  ): Promise<void> {
    await tx.insert(projectStageTransitions).values({
      tenantId: move.tenantId,
      projectId: move.projectId,
      fromStage: from,
      toStage: to,
      reasonCode,
      reason,
      evidenceKind: move.evidence.kind,
      evidenceId: move.evidence.id,
      changedBy: move.actorId,
    });
    await this.audit.record(tx, {
      actorType: move.actorId === null ? 'system' : 'user',
      actorId: move.actorId,
      action: reasonCode === 'reopened' ? 'project.stage_reopened' : 'project.stage_advanced',
      recordType: 'project',
      recordId: move.projectId,
      before: { stage: from },
      after: { stage: to, evidence: { kind: move.evidence.kind, id: move.evidence.id } },
    });
  }
}
