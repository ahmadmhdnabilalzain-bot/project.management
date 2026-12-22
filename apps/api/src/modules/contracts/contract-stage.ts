/**
 * The stage rule of the register (leader ruling on P-CON-2): a consultant is appointed in any
 * stage, so a `consultancy` contract may be written at once; every other kind waits for the
 * contracts stages. The policy guard cannot know the kind, so the service asks here, inside the
 * writing transaction, with the project row share-locked so that no stage move can overtake it.
 */
import { stageAllows } from '@pm/policy';
import { eq } from 'drizzle-orm';
import { StageGateClosedError } from '../../platform/authz/stage-gate-closed.error.js';
import { projectEarlyWorks } from '../../platform/database/schema/project-early-works.js';
import { projects } from '../../platform/database/schema/projects.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractNotFound } from './contract-errors.js';
import type { ContractKind } from './contract-values.js';

/** Stands for "the contracts family": `subcontract` is written in exactly its stages. */
const CONTRACTS_FAMILY = 'subcontract:create';

export async function assertStageAllowsKind(
  tx: TenantTransaction,
  projectId: string,
  kind: ContractKind,
): Promise<void> {
  if (kind === 'consultancy') return;
  const [project] = await tx
    .select({ stage: projects.stage })
    .from(projects)
    .where(eq(projects.id, projectId))
    .for('share');
  if (project === undefined) throw contractNotFound();
  const marks = await tx
    .select({ projectId: projectEarlyWorks.projectId })
    .from(projectEarlyWorks)
    .where(eq(projectEarlyWorks.projectId, projectId));
  const { stage } = project;
  if (!stageAllows(CONTRACTS_FAMILY, stage, marks.length > 0)) {
    throw new StageGateClosedError('contract', stage);
  }
}
