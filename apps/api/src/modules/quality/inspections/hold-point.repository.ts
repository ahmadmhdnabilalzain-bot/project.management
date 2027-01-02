/** What a work inspection needs of the plan point it names (design 04-itp §4 and §5). */
import type { ItpChecklistItem, ItpPointType, ItpStatus } from '@pm/contracts';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  holdPointReleases,
  inspectionAttempts,
  inspectionRequests,
  itp,
  itpPoints,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface PlanPoint {
  readonly pointId: string;
  readonly planId: string;
  readonly planRef: string;
  readonly planStatus: ItpStatus;
  readonly ownerOrgId: string;
  readonly disciplineCode: string;
  readonly wbsNodeId: string;
  readonly stepNo: number;
  readonly pointType: ItpPointType;
  readonly title: string;
  readonly criteria: string | null;
  readonly noticeHours: number;
  readonly checklist: readonly ItpChecklistItem[];
}

export class HoldPointRepository {
  /** The points of one company's plans in use, in the order of the plan and its steps. */
  async usable(
    tx: TenantTransaction,
    of: {
      readonly projectId: string;
      readonly ownerOrgId: string;
      /** The trades the caller is limited to, or null for any. */
      readonly trades: readonly string[] | null;
    },
    limit: number,
  ) {
    return await tx
      .select({
        pointId: itpPoints.id,
        itpRef: itp.ref,
        stepNo: itpPoints.stepNo,
        pointType: itpPoints.pointType,
        title: itpPoints.title,
        disciplineCode: itp.disciplineCode,
        noticeHours: itpPoints.noticeHours,
        wbsNodeId: itp.wbsNodeId,
      })
      .from(itpPoints)
      .innerJoin(itp, eq(itp.id, itpPoints.itpId))
      .where(
        and(
          eq(itp.projectId, of.projectId),
          eq(itp.ownerOrgId, of.ownerOrgId),
          eq(itp.status, 'active'),
          of.trades === null ? undefined : inArray(itp.disciplineCode, [...of.trades]),
        ),
      )
      .orderBy(itp.ref, itpPoints.stepNo)
      .limit(limit);
  }

  /** With `lock`, the plan is held so that it cannot be closed before the transaction ends. */
  async point(
    tx: TenantTransaction,
    projectId: string,
    pointId: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<PlanPoint | null> {
    const query = tx
      .select({ plan: itp, point: itpPoints })
      .from(itpPoints)
      .innerJoin(itp, eq(itp.id, itpPoints.itpId))
      .where(and(eq(itpPoints.projectId, projectId), eq(itpPoints.id, pointId)));
    const [row] = await (options.lock ? query.for('share', { of: itp }) : query);
    if (!row) return null;
    const { plan, point } = row;
    return {
      pointId: point.id,
      planId: plan.id,
      planRef: plan.ref,
      planStatus: plan.status as ItpStatus,
      ownerOrgId: plan.ownerOrgId,
      disciplineCode: plan.disciplineCode,
      wbsNodeId: plan.wbsNodeId,
      stepNo: point.stepNo,
      pointType: point.pointType as ItpPointType,
      title: point.title,
      criteria: point.criteria,
      noticeHours: point.noticeHours,
      checklist: point.checklist,
    };
  }

  /** A plan speaks for its work package and what lies under it, and for no other. */
  async covers(tx: TenantTransaction, point: PlanPoint, wbsNodeId: string): Promise<boolean> {
    const planNode = alias(wbsNodes, 'plan_node');
    const [row] = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .innerJoin(
        planNode,
        or(
          eq(wbsNodes.path, planNode.path),
          sql`starts_with(${wbsNodes.path}, ${planNode.path} || '/')`,
        ),
      )
      .where(and(eq(wbsNodes.id, wbsNodeId), eq(planNode.id, point.wbsNodeId)));
    return row !== undefined;
  }

  /** R-5 and R-6: an earlier hold point not released, or an earlier point last found rejected. */
  async blockedBefore(tx: TenantTransaction, point: PlanPoint): Promise<boolean> {
    const earlier = and(eq(itpPoints.itpId, point.planId), lt(itpPoints.stepNo, point.stepNo));
    const [unreleased] = await tx
      .select({ id: itpPoints.id })
      .from(itpPoints)
      .leftJoin(holdPointReleases, eq(holdPointReleases.itpPointId, itpPoints.id))
      .where(and(earlier, eq(itpPoints.pointType, 'hold'), isNull(holdPointReleases.id)))
      .limit(1);
    if (unreleased) return true;
    // The newest recorded result of each earlier point decides it.
    const latest = await tx
      .selectDistinctOn([itpPoints.id], { result: inspectionAttempts.result })
      .from(itpPoints)
      .innerJoin(inspectionRequests, eq(inspectionRequests.itpPointId, itpPoints.id))
      .innerJoin(inspectionAttempts, eq(inspectionAttempts.requestId, inspectionRequests.id))
      .where(and(earlier, isNotNull(inspectionAttempts.result)))
      .orderBy(itpPoints.id, desc(inspectionAttempts.inspectedAt));
    return latest.some((row) => row.result === 'rejected');
  }

  /** False when the point was released already: a second inspection of it releases nothing. */
  async release(
    tx: TenantTransaction,
    row: typeof holdPointReleases.$inferInsert,
  ): Promise<boolean> {
    const inserted = await tx
      .insert(holdPointReleases)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: holdPointReleases.id });
    return inserted.length > 0;
  }

  async releasedAt(tx: TenantTransaction, pointId: string): Promise<Date | null> {
    const [row] = await tx
      .select({ releasedAt: holdPointReleases.releasedAt })
      .from(holdPointReleases)
      .where(eq(holdPointReleases.itpPointId, pointId));
    return row?.releasedAt ?? null;
  }
}
