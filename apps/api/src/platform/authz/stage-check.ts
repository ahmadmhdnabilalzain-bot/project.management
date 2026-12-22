import { isExemptFromStageGate, isStageGated, type Permission, stageAllows } from '@pm/policy';
import { forbidden, notFound } from './authz-errors.js';
import type { ProjectStageState } from './project-stage-reader.js';
import { StageGateClosedError } from './stage-gate-closed.error.js';

export interface StageCheck {
  readonly principalId: string;
  readonly permission: Permission;
  readonly resource: {
    readonly projectId?: string | undefined;
    readonly resourceType?: string | undefined;
  };
  /** Where a project is now. Undefined when the application has no way to know. */
  readonly readStage: ((projectId: string) => Promise<ProjectStageState | undefined>) | undefined;
  readonly logger: {
    info(fields: Record<string, unknown>, message: string): void;
    error(fields: Record<string, unknown>, message: string): void;
  };
}

/**
 * The one stage check of the application (tender design section 2.2), for a write `decide` has
 * already allowed. Fails closed: a gated write needs a project and a way to read its stage.
 */
export async function assertStageAllows({
  principalId,
  permission,
  resource: { projectId, resourceType },
  readStage,
  logger,
}: StageCheck): Promise<void> {
  if (!isStageGated(permission) || isExemptFromStageGate(permission, resourceType)) {
    return;
  }
  if (projectId === undefined || readStage === undefined) {
    logger.error(
      { permission, hasProject: projectId !== undefined },
      'A stage-gated permission needs a project and a stage reader',
    );
    throw forbidden();
  }
  const state = await readStage(projectId);
  if (state === undefined) {
    throw notFound();
  }
  const { stage, earlyWorks } = state;
  if (stageAllows(permission, stage, earlyWorks)) {
    return;
  }
  logger.info(
    { principalId, permission, stage, effect: 'deny', reason: 'STAGE_GATE_CLOSED' },
    'Authorization decision',
  );
  throw new StageGateClosedError(permission.split(':')[0] ?? '', stage);
}
