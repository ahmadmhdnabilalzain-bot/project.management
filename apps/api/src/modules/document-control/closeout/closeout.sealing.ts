/** Verdicts are sealed by the decision of their step, as its marks are. */
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { asc, eq } from 'drizzle-orm';
import {
  submittalPointVerdictDrafts,
  submittalPointVerdicts,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { actionRequiredByDefault } from '../markup/domain/stamp-rules.js';
import { reopenedWithApproval } from './closeout.errors.js';

/** The ids and versions of the step's unsealed verdicts, for the digest of what a decision seals. */
export async function verdictDraftVersions(
  tx: TenantTransaction,
  stepId: string,
): Promise<string[]> {
  const rows = await tx
    .select({
      id: submittalPointVerdictDrafts.id,
      version: submittalPointVerdictDrafts.rowVersion,
    })
    .from(submittalPointVerdictDrafts)
    .where(eq(submittalPointVerdictDrafts.workflowStepId, stepId));
  return rows.map((row) => `${row.id}:${String(row.version)}`);
}

export async function sealVerdicts(
  tx: TenantTransaction,
  stepId: string,
  outcome: WorkflowDecisionOutcome,
): Promise<void> {
  const drafts = await tx
    .select()
    .from(submittalPointVerdictDrafts)
    .where(eq(submittalPointVerdictDrafts.workflowStepId, stepId))
    .orderBy(asc(submittalPointVerdictDrafts.id))
    .for('update');
  if (drafts.length === 0) return;
  // An approval sends nothing back, so it cannot leave a point open.
  if (!actionRequiredByDefault(outcome) && drafts.some((draft) => draft.verdict === 'reopen')) {
    throw reopenedWithApproval();
  }
  await tx.insert(submittalPointVerdicts).values(
    drafts.map(({ ownerOrgId, rowVersion: _version, ...draft }) => ({
      ...draft,
      authorOrgId: ownerOrgId,
    })),
  );
  await tx
    .delete(submittalPointVerdictDrafts)
    .where(eq(submittalPointVerdictDrafts.workflowStepId, stepId));
}
