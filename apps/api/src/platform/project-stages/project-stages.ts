import { PROJECT_STAGES, type ProjectStage } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../audit/audit-writer.js';
import { projectEarlyWorks } from '../database/schema/project-early-works.js';
import {
  projectStageTransitions,
  type StageReasonCode,
} from '../database/schema/project-stage-transitions.js';
import { projects } from '../database/schema/projects.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { RequestValidationError } from '../errors/request-validation.error.js';
import type { MoneyGuard } from '../money-guard/index.js';
import { ProjectStageMoveError } from './project-stage-move.error.js';

/** The CHECK on the column counts characters, so this does too. */
const MAX_REASON_LENGTH = 500;

const AUDIT_ACTIONS: Readonly<Record<StageReasonCode, string>> = {
  guard_met: 'project.stage_advanced',
  reopened: 'project.stage_reopened',
  opening: 'project.stage_opened',
};

/** The record that met the guard, for example the issued tender or the signed contract. */
export interface StageEvidence {
  readonly kind: string;
  readonly id: string;
}

export interface ProjectRef {
  readonly tenantId: string;
  readonly projectId: string;
}

export interface StageMove extends ProjectRef {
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

  /**
   * For a project that joins when work is already under way: from `appointment` to any stage, as
   * its first move, or forward from `design` where the only move so far is G1's. The caller
   * checks the actor may advance stages.
   */
  async open(
    tx: TenantTransaction,
    move: StageMove & { to: ProjectStage; reason: string },
  ): Promise<void> {
    const reason = this.checkedReason(move.reason);
    const current = await this.lockStage(tx, move);
    const forward = PROJECT_STAGES.indexOf(move.to) > PROJECT_STAGES.indexOf(current);
    if (!forward || !(await this.isUnopened(tx, move, current))) {
      throw new ProjectStageMoveError(current, move.to);
    }
    await this.write(tx, move, current, move.to, 'opening', reason);
  }

  /** Whether {@link open} would be accepted now, to some stage. */
  async canOpen(tx: TenantTransaction, project: ProjectRef): Promise<boolean> {
    return this.isUnopened(tx, project, await this.stageOf(tx, project, false));
  }

  /** Nothing has moved it yet, or only its consultant joining did (G1). */
  private async isUnopened(
    tx: TenantTransaction,
    { tenantId, projectId }: ProjectRef,
    current: ProjectStage,
  ): Promise<boolean> {
    if (current === 'appointment') return true;
    if (current !== 'design') return false;
    const history = await tx
      .select({
        from: projectStageTransitions.fromStage,
        reasonCode: projectStageTransitions.reasonCode,
        evidenceKind: projectStageTransitions.evidenceKind,
      })
      .from(projectStageTransitions)
      .where(
        and(
          eq(projectStageTransitions.tenantId, tenantId),
          eq(projectStageTransitions.projectId, projectId),
        ),
      )
      .limit(2);
    const [only, ...more] = history;
    return (
      more.length === 0 &&
      only?.from === 'appointment' &&
      only.reasonCode === 'guard_met' &&
      only.evidenceKind === 'participant'
    );
  }

  /** Back from `tender` to `design`, the only way back. The caller checks no tender is issued. */
  async reopenDesign(tx: TenantTransaction, move: StageMove & { reason: string }): Promise<void> {
    const reason = this.checkedReason(move.reason);
    const current = await this.lockStage(tx, move);
    if (current !== 'tender') {
      throw new ProjectStageMoveError(current, 'design');
    }
    await this.write(tx, move, current, 'design', 'reopened', reason);
  }

  /**
   * Records that enabling works have started. Returns false, and writes nothing, when the project
   * already carries the mark.
   */
  async markEarlyWorks(
    tx: TenantTransaction,
    mark: StageMove & { actorId: string },
  ): Promise<boolean> {
    const inserted = await tx
      .insert(projectEarlyWorks)
      .values({
        tenantId: mark.tenantId,
        projectId: mark.projectId,
        evidenceKind: mark.evidence.kind,
        evidenceId: mark.evidence.id,
        markedBy: mark.actorId,
      })
      .onConflictDoNothing()
      .returning({ projectId: projectEarlyWorks.projectId });
    if (inserted.length === 0) {
      return false;
    }
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: mark.actorId,
      action: 'project.early_works_marked',
      recordType: 'project',
      recordId: mark.projectId,
      after: { evidence: { kind: mark.evidence.kind, id: mark.evidence.id } },
    });
    return true;
  }

  private checkedReason(reason: string): string {
    const text = reason.trim();
    if (text === '' || Array.from(text).length > MAX_REASON_LENGTH) {
      throw new RequestValidationError([
        { path: 'reason', message: `Between 1 and ${String(MAX_REASON_LENGTH)} characters.` },
      ]);
    }
    this.money.check('reason', text);
    return text;
  }

  private lockStage(tx: TenantTransaction, move: ProjectRef): Promise<ProjectStage> {
    return this.stageOf(tx, move, true);
  }

  private async stageOf(
    tx: TenantTransaction,
    { tenantId, projectId }: ProjectRef,
    lock: boolean,
  ): Promise<ProjectStage> {
    const query = tx
      .select({ stage: projects.stage })
      .from(projects)
      .where(and(eq(projects.tenantId, tenantId), eq(projects.id, projectId)));
    const [project] = await (lock ? query.for('no key update') : query);
    if (project === undefined) {
      throw new Error(`Project ${projectId} is not visible in this transaction.`);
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
      action: AUDIT_ACTIONS[reasonCode],
      recordType: 'project',
      recordId: move.projectId,
      before: { stage: from },
      after: { stage: to, evidence: { kind: move.evidence.kind, id: move.evidence.id } },
    });
  }
}
