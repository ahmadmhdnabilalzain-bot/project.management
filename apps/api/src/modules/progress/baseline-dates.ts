/**
 * What other modules may ask of the programme: when an activity is planned to start, by the newest
 * locked baseline. A work package starts when the first of the activities under it does.
 */
import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import {
  baselineProgramme,
  baselineProgrammeItem,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface PlannedStart {
  readonly baselineId: string;
  readonly plannedStart: string;
}

export async function plannedStartOf(
  tx: TenantTransaction,
  projectId: string,
  wbsNodeId: string,
): Promise<PlannedStart | null> {
  const [baseline] = await tx
    .select({ id: baselineProgramme.id })
    .from(baselineProgramme)
    .where(and(eq(baselineProgramme.projectId, projectId), isNotNull(baselineProgramme.lockedAt)))
    .orderBy(desc(baselineProgramme.lockedAt))
    .limit(1);
  if (baseline === undefined) return null;
  const [first] = await tx
    .select({ plannedStart: baselineProgrammeItem.plannedStart })
    .from(baselineProgrammeItem)
    .innerJoin(wbsNodes, eq(wbsNodes.id, baselineProgrammeItem.wbsNodeId))
    .where(
      and(
        eq(baselineProgrammeItem.baselineId, baseline.id),
        eq(wbsNodes.projectId, projectId),
        sql`starts_with(${wbsNodes.path}, (select asked.path from ${wbsNodes} asked
          where asked.id = ${wbsNodeId} and asked.project_id = ${projectId}))`,
      ),
    )
    .orderBy(asc(baselineProgrammeItem.plannedStart))
    .limit(1);
  return first === undefined ? null : { baselineId: baseline.id, plannedStart: first.plannedStart };
}
