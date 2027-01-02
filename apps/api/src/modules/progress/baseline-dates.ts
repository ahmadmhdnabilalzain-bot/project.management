/**
 * What other modules may ask of the programme: when an activity is planned to start, by the newest
 * locked baseline. A work package starts when the first of the activities under it does. A person
 * is answered only where they may see the progress of every one of those activities: a hidden one
 * answers like an activity that has no date.
 */
import type { Principal } from '@pm/policy';
import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import {
  baselineProgramme,
  baselineProgrammeItem,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProgressReadRepository } from './progress-read.repository.js';
import { ProgressRepository } from './progress.repository.js';
import { visibleLeavesOf } from './progress.resource.js';

export interface PlannedStart {
  readonly baselineId: string;
  readonly plannedStart: string;
}

async function seesAll(
  tx: TenantTransaction,
  viewer: Principal,
  projectId: string,
  leafIds: readonly string[],
): Promise<boolean> {
  const attributes = await new ProgressReadRepository().leafAttributes(tx, projectId);
  const oversight = await new ProgressRepository().recordOnlyOversight(tx, projectId, viewer.orgId);
  const leaves = [...attributes].map(([id, leaf]) => ({
    id,
    ...leaf,
    actsForRecordOnly: oversight.has(leaf.responsibleOrgId ?? ''),
  }));
  return leafIds.every(visibleLeavesOf(viewer, projectId, leaves));
}

/** `viewer` is left out only where the platform itself moves dates it derived before. */
export async function plannedStartOf(
  tx: TenantTransaction,
  projectId: string,
  wbsNodeId: string,
  viewer?: Principal,
): Promise<PlannedStart | null> {
  const [baseline] = await tx
    .select({ id: baselineProgramme.id })
    .from(baselineProgramme)
    .where(and(eq(baselineProgramme.projectId, projectId), isNotNull(baselineProgramme.lockedAt)))
    .orderBy(desc(baselineProgramme.lockedAt))
    .limit(1);
  if (baseline === undefined) return null;
  const [asked] = await tx
    .select({ path: wbsNodes.path })
    .from(wbsNodes)
    .where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.id, wbsNodeId)));
  if (asked === undefined) return null;
  const items = await tx
    .select({
      leafId: baselineProgrammeItem.wbsNodeId,
      plannedStart: baselineProgrammeItem.plannedStart,
    })
    .from(baselineProgrammeItem)
    .innerJoin(wbsNodes, eq(wbsNodes.id, baselineProgrammeItem.wbsNodeId))
    .where(
      and(
        eq(baselineProgrammeItem.baselineId, baseline.id),
        eq(wbsNodes.projectId, projectId),
        // The node itself or below it: `/A1` does not hold `/A10`.
        sql`(${wbsNodes.path} = ${asked.path} or starts_with(${wbsNodes.path}, ${`${asked.path}/`}))`,
      ),
    )
    .orderBy(asc(baselineProgrammeItem.plannedStart));
  const [first] = items;
  if (first === undefined) return null;
  const leafIds = items.map((item) => item.leafId);
  if (viewer !== undefined && !(await seesAll(tx, viewer, projectId, leafIds))) return null;
  return { baselineId: baseline.id, plannedStart: first.plannedStart };
}
