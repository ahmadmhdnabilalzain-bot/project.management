import type { HintRunMode } from '@pm/contracts';
import { and, desc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { aiHintRuns } from '../hints.schema.js';

/** The index that lets a company have one run of a file in progress. */
export const ONE_ACTIVE_RUN = 'ai_hint_runs_one_active_uq';

/** The run that won a race with this request; it may have finished since. */
export async function latestRun(
  tx: TenantTransaction,
  of: { orgId: string; revisionId: string; mode: HintRunMode; attachmentId: string },
): Promise<typeof aiHintRuns.$inferSelect> {
  const [row] = await tx
    .select()
    .from(aiHintRuns)
    .where(
      and(
        eq(aiHintRuns.submittalRevisionId, of.revisionId),
        eq(aiHintRuns.mode, of.mode),
        eq(aiHintRuns.attachmentId, of.attachmentId),
        eq(aiHintRuns.ownerOrgId, of.orgId),
      ),
    )
    .orderBy(desc(aiHintRuns.createdAt))
    .limit(1);
  if (row === undefined) throw new Error('A run that blocks another of its company is readable.');
  return row;
}
