import { and, asc, desc, eq, exists, gt, isNotNull, lt, or, sql } from 'drizzle-orm';
import {
  baselineDecision,
  baselineProgramme,
  baselineProgrammeItem,
  baselineWeekPoint,
  participants,
  plannedCurveOverride,
  progressBaselineSettings,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type BaselineRow = Omit<typeof baselineProgramme.$inferSelect, 'daysOff'> & {
  readonly hasCalendar: boolean;
};
export type DecisionRow = typeof baselineDecision.$inferSelect;

export interface BaselineSettings {
  readonly approvalMode: 'approve' | 'acknowledge';
  readonly approverPartyType: string;
}

/** Design §3.2. */
const DEFAULT_SETTINGS: BaselineSettings = {
  approvalMode: 'approve',
  approverPartyType: 'lead_consultant',
};

export interface ItemRow {
  readonly wbsNodeId: string;
  readonly code: string;
  readonly name: string;
  readonly plannedStart: string;
  readonly plannedFinish: string;
  readonly totalFloatDays: number | null;
  readonly responsibleOrgId: string | null;
}

/** At most 100 decisions are shown; a baseline has a handful. */
const MAX_DECISIONS = 100;

const columns = {
  id: baselineProgramme.id,
  tenantId: baselineProgramme.tenantId,
  projectId: baselineProgramme.projectId,
  kind: baselineProgramme.kind,
  versionNo: baselineProgramme.versionNo,
  weightSetId: baselineProgramme.weightSetId,
  programmeSha256: baselineProgramme.programmeSha256,
  lockedAt: baselineProgramme.lockedAt,
  lockedBy: baselineProgramme.lockedBy,
  weekendDays: baselineProgramme.weekendDays,
  reason: baselineProgramme.reason,
  hasCalendar: sql<boolean>`${baselineProgramme.daysOff} is not null`,
};

/** A reader who sees no drafts sees what was submitted to them or locked. */
const visibleTo = (tx: TenantTransaction, seesDrafts: boolean) =>
  seesDrafts
    ? undefined
    : or(
        isNotNull(baselineProgramme.lockedAt),
        exists(
          tx
            .select({ one: sql`1` })
            .from(baselineDecision)
            .where(eq(baselineDecision.baselineId, baselineProgramme.id)),
        ),
      );

/** Storage of the baseline steps. Every method runs inside the caller's `withScope`. */
export class BaselineRepository {
  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    seesDrafts = true,
  ): Promise<BaselineRow | null> {
    const [row] = await tx
      .select(columns)
      .from(baselineProgramme)
      .where(
        and(
          eq(baselineProgramme.projectId, projectId),
          eq(baselineProgramme.id, id),
          visibleTo(tx, seesDrafts),
        ),
      );
    return row ?? null;
  }

  async page(
    tx: TenantTransaction,
    projectId: string,
    beforeVersion: number | undefined,
    limit: number,
    seesDrafts: boolean,
  ): Promise<BaselineRow[]> {
    return tx
      .select(columns)
      .from(baselineProgramme)
      .where(
        and(
          eq(baselineProgramme.projectId, projectId),
          beforeVersion === undefined ? undefined : lt(baselineProgramme.versionNo, beforeVersion),
          visibleTo(tx, seesDrafts),
        ),
      )
      .orderBy(desc(baselineProgramme.versionNo))
      .limit(limit);
  }

  async newestVersion(tx: TenantTransaction, projectId: string): Promise<number> {
    const [row] = await tx
      .select({ version: sql<number>`coalesce(max(${baselineProgramme.versionNo}), 0)::int` })
      .from(baselineProgramme)
      .where(eq(baselineProgramme.projectId, projectId));
    return row?.version ?? 0;
  }

  async hasLocked(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: baselineProgramme.id })
      .from(baselineProgramme)
      .where(and(eq(baselineProgramme.projectId, projectId), isNotNull(baselineProgramme.lockedAt)))
      .limit(1);
    return rows.length > 0;
  }

  async settings(tx: TenantTransaction, projectId: string): Promise<BaselineSettings> {
    const [row] = await tx
      .select({
        approvalMode: progressBaselineSettings.approvalMode,
        approverPartyType: progressBaselineSettings.approverPartyType,
      })
      .from(progressBaselineSettings)
      .where(eq(progressBaselineSettings.projectId, projectId));
    return row === undefined ? DEFAULT_SETTINGS : (row as BaselineSettings);
  }

  /** The newest ones, oldest first: the last is always the state of the baseline. */
  async decisions(tx: TenantTransaction, baselineId: string): Promise<DecisionRow[]> {
    const newest = await tx
      .select()
      .from(baselineDecision)
      .where(eq(baselineDecision.baselineId, baselineId))
      .orderBy(desc(baselineDecision.decidedAt))
      .limit(MAX_DECISIONS);
    return newest.reverse();
  }

  async addDecision(
    tx: TenantTransaction,
    row: typeof baselineDecision.$inferInsert,
  ): Promise<void> {
    await tx.insert(baselineDecision).values(row);
  }

  async hasPartyType(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    partyType: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          sql`${participants.partyType} = ${partyType}`,
          eq(participants.status, 'active'),
          sql`${participants.deletedAt} is null`,
        ),
      );
    return rows.length > 0;
  }

  /** Of a draft. */
  async change(
    tx: TenantTransaction,
    baselineId: string,
    values: Partial<
      Pick<
        typeof baselineProgramme.$inferInsert,
        'kind' | 'weightSetId' | 'programmeSha256' | 'reason'
      >
    >,
  ): Promise<void> {
    await tx.update(baselineProgramme).set(values).where(eq(baselineProgramme.id, baselineId));
  }

  /** Every line of the programme and its curves, as text, in a fixed order: what gets hashed. */
  async content(tx: TenantTransaction, baselineId: string): Promise<string[]> {
    const result = await tx.execute<{ line: string }>(sql`
      select line from (
        select concat_ws('|', 'item', wbs_node_id, planned_start, planned_finish,
                         effort_milli_hours, total_float_days, responsible_org_id) as line
          from ${baselineProgrammeItem} where baseline_id = ${baselineId}
        union all
        select concat_ws('|', 'week', scope_node_id, week_ending, planned_ppm)
          from ${baselineWeekPoint} where baseline_id = ${baselineId}
        union all
        select concat_ws('|', 'curve', wbs_node_id, point_date, planned_ppm)
          from ${plannedCurveOverride} where baseline_id = ${baselineId}
      ) content
      order by line`);
    return result.rows.map((row) => row.line);
  }

  async itemSpans(
    tx: TenantTransaction,
    baselineId: string,
  ): Promise<{ wbsNodeId: string; plannedStart: string; plannedFinish: string }[]> {
    return tx
      .select({
        wbsNodeId: baselineProgrammeItem.wbsNodeId,
        plannedStart: baselineProgrammeItem.plannedStart,
        plannedFinish: baselineProgrammeItem.plannedFinish,
      })
      .from(baselineProgrammeItem)
      .where(eq(baselineProgrammeItem.baselineId, baselineId));
  }

  async storeWorkingDays(
    tx: TenantTransaction,
    baselineId: string,
    days: readonly { id: string; days: number }[],
  ): Promise<void> {
    if (days.length === 0) return;
    await tx.execute(sql`
      update baseline_programme_item i set planned_working_days = v.days
      from jsonb_to_recordset(${JSON.stringify(days)}::jsonb) as v(id uuid, days integer)
      where i.baseline_id = ${baselineId} and i.wbs_node_id = v.id`);
  }

  /** In node id order, which never changes under a reader. */
  async items(
    tx: TenantTransaction,
    baselineId: string,
    after: string | undefined,
    limit: number,
  ): Promise<ItemRow[]> {
    return tx
      .select({
        wbsNodeId: baselineProgrammeItem.wbsNodeId,
        code: wbsNodes.code,
        name: wbsNodes.nameEn,
        plannedStart: baselineProgrammeItem.plannedStart,
        plannedFinish: baselineProgrammeItem.plannedFinish,
        totalFloatDays: baselineProgrammeItem.totalFloatDays,
        responsibleOrgId: baselineProgrammeItem.responsibleOrgId,
      })
      .from(baselineProgrammeItem)
      .innerJoin(wbsNodes, eq(wbsNodes.id, baselineProgrammeItem.wbsNodeId))
      .where(
        and(
          eq(baselineProgrammeItem.baselineId, baselineId),
          after === undefined ? undefined : gt(baselineProgrammeItem.wbsNodeId, after),
        ),
      )
      .orderBy(asc(baselineProgrammeItem.wbsNodeId))
      .limit(limit);
  }
}
