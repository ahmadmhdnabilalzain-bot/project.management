import type { CurvePoint, LeafPlan } from '@pm/progress';
import { and, desc, eq, gt, isNotNull, isNull, lte, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  baselineProgramme,
  baselineWeekPoint,
  baselineProgrammeItem,
  locationNodes,
  plannedCurveOverride,
  progressEntry,
  progressLeafCurrent,
  progressVerification,
  progressWeight,
  progressWeightSet,
  wbsNodes,
  wbsProgressConfig,
} from '../../platform/database/schema/index.js';
import type { CalendarRules, IsoWeekday } from '../../platform/calendar/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ViewNode } from './progress-view.js';

export interface LeafAttributes {
  readonly method: string;
  readonly responsibleOrgId: string | null;
  readonly discipline: string | null;
  readonly locationPath: string | null;
}

export interface LeafValue {
  readonly claimedPpm: number;
  readonly certifiedPpm: number | null;
  readonly claimedEntryId: string;
  /** The `If-Match` value of a decision. `null` for a historical read. */
  readonly rowVersion: number | null;
}

export interface ProgrammeItem {
  readonly plannedStart: string;
  readonly plannedFinish: string;
  readonly totalFloatDays: number | null;
}

export interface ActiveWeights {
  readonly versionNo: number;
  readonly byNode: ReadonlyMap<string, { readonly weightBp: number; readonly nano: bigint | null }>;
}

export interface LockedBaseline {
  readonly versionNo: number;
  readonly plans: ReadonlyMap<string, LeafPlan>;
  /**
   * The working calendar stored when the baseline was locked. `null` only where no plan needs one:
   * the database refuses to lock programme dates without it.
   */
  readonly calendar: CalendarRules | null;
  /** The weekly curve of the project root and of packages, by node (design §3.7). */
  readonly weekly: ReadonlyMap<string, readonly CurvePoint[]>;
}

/**
 * Reads of the overview and the node list. Every method runs inside the caller's `withScope`
 * transaction, so row-level security bounds it to one tenant and project.
 */
interface CurveRow extends Record<string, unknown> {
  wbsNodeId: string;
  pointDate: string;
  plannedPpm: number;
}

/** Newest first with NULLS LAST, as the ledger indexes are built: plain DESC would sort again. */
const newest = (column: AnyPgColumn) => sql`${column} desc nulls last`;

/** At most 31 scopes of 520 weeks, by the import's limits. */
async function weekCurves(
  tx: TenantTransaction,
  baselineId: string,
): Promise<Map<string, CurvePoint[]>> {
  const rows = await tx
    .select()
    .from(baselineWeekPoint)
    .where(eq(baselineWeekPoint.baselineId, baselineId))
    .orderBy(baselineWeekPoint.weekEnding);
  const curves = new Map<string, CurvePoint[]>();
  for (const row of rows) {
    const curve = curves.get(row.scopeNodeId) ?? [];
    curve.push({ date: row.weekEnding, ppm: row.plannedPpm });
    curves.set(row.scopeNodeId, curve);
  }
  return curves;
}

/**
 * Of each node's curve only what fixes its value on `date`: the last point up to it and the first
 * one after it. Two index probes per node, however long the curve is.
 */
async function curvePointsAround(
  tx: TenantTransaction,
  baselineId: string,
  date: string,
  nodeIds: readonly string[],
): Promise<CurveRow[]> {
  if (nodeIds.length === 0) return [];
  const t = plannedCurveOverride;
  const node = sql`n.id`;
  // A point written before the date check may hold `infinity`, which no curve can use.
  const usable = sql`${t.pointDate} between date '2000-01-01' and date '2099-12-31'`;
  const result = await tx.execute<CurveRow>(sql`
    select p.wbs_node_id as "wbsNodeId", p.point_date::text as "pointDate",
           p.planned_ppm as "plannedPpm"
    from unnest(${uuidArray(nodeIds)}) as n(id)
    cross join lateral (
      (select ${t.wbsNodeId}, ${t.pointDate}, ${t.plannedPpm} from ${t}
       where ${and(eq(t.baselineId, baselineId), eq(t.wbsNodeId, node), lte(t.pointDate, date), usable)}
       order by ${t.pointDate} desc limit 1)
      union all
      (select ${t.wbsNodeId}, ${t.pointDate}, ${t.plannedPpm} from ${t}
       where ${and(eq(t.baselineId, baselineId), eq(t.wbsNodeId, node), gt(t.pointDate, date), usable)}
       order by ${t.pointDate} asc limit 1)
    ) p
    order by p.point_date`);
  return result.rows;
}

async function curvePoints(tx: TenantTransaction, baselineId: string): Promise<CurveRow[]> {
  const t = plannedCurveOverride;
  return tx
    .select({
      wbsNodeId: t.wbsNodeId,
      pointDate: t.pointDate,
      plannedPpm: t.plannedPpm,
    })
    .from(t)
    .where(
      // A point written before the date check may hold `infinity`, which no curve can use.
      and(
        eq(t.baselineId, baselineId),
        sql`${t.pointDate} between date '2000-01-01' and date '2099-12-31'`,
      ),
    )
    .orderBy(t.pointDate);
}

async function newestLocked(tx: TenantTransaction, projectId: string) {
  const [baseline] = await tx
    .select({
      id: baselineProgramme.id,
      versionNo: baselineProgramme.versionNo,
      weekendDays: baselineProgramme.weekendDays,
      // As text: the driver would turn a `date[]` into instants in the server's time zone.
      daysOff: sql<string[] | null>`${baselineProgramme.daysOff}::text[]`,
    })
    .from(baselineProgramme)
    .where(and(eq(baselineProgramme.projectId, projectId), isNotNull(baselineProgramme.lockedAt)))
    .orderBy(desc(baselineProgramme.versionNo))
    .limit(1);
  return baseline ?? null;
}

/** A planner's curve wins over the dates of the programme item (design §3.3). */
async function planOf(
  tx: TenantTransaction,
  baseline: NonNullable<Awaited<ReturnType<typeof newestLocked>>>,
  points: readonly CurveRow[],
  nodeIds: readonly string[],
): Promise<LockedBaseline> {
  const curves = new Map<string, { date: string; ppm: number }[]>();
  for (const point of points) {
    const curve = curves.get(point.wbsNodeId) ?? [];
    curve.push({ date: point.pointDate, ppm: point.plannedPpm });
    curves.set(point.wbsNodeId, curve);
  }
  const plans = new Map<string, LeafPlan>(await programmeDates(tx, baseline.id, nodeIds));
  for (const [nodeId, curve] of curves) plans.set(nodeId, { kind: 'override', points: curve });
  const weekly = await weekCurves(tx, baseline.id);
  return { versionNo: baseline.versionNo, plans, calendar: storedCalendar(baseline), weekly };
}

/** The linear plan of each node that has dates in the baseline, by the items' primary key. */
async function programmeDates(
  tx: TenantTransaction,
  baselineId: string,
  nodeIds: readonly string[],
): Promise<[string, LeafPlan][]> {
  if (nodeIds.length === 0) return [];
  const t = baselineProgrammeItem;
  const rows = await tx
    .select({ nodeId: t.wbsNodeId, plannedStart: t.plannedStart, plannedFinish: t.plannedFinish })
    .from(t)
    .where(and(eq(t.baselineId, baselineId), sql`${t.wbsNodeId} = any(${uuidArray(nodeIds)})`));
  return rows.map(({ nodeId, ...dates }) => [nodeId, { kind: 'linear', ...dates }]);
}

function storedCalendar(stored: {
  weekendDays: number[] | null;
  daysOff: string[] | null;
}): CalendarRules | null {
  const { weekendDays, daysOff } = stored;
  if (weekendDays === null || daysOff === null) return null;
  // `WorkingCalendar` refuses a number that is not an ISO weekday.
  return { weekendDays: weekendDays as IsoWeekday[], holidays: daysOff };
}

/** A list of ids as one bound parameter. */
const uuidArray = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;

export class ProgressReadRepository {
  async nodes(tx: TenantTransaction, projectId: string): Promise<ViewNode[]> {
    return tx
      .select({
        id: wbsNodes.id,
        parentId: wbsNodes.parentId,
        code: wbsNodes.code,
        sortOrder: wbsNodes.sortOrder,
        name: wbsNodes.nameEn,
        nameAr: wbsNodes.nameAr,
      })
      .from(wbsNodes)
      .where(and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.deletedAt)));
  }

  /** The programme dates and float of each activity in the newest locked baseline. */
  async programmeItems(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<Map<string, ProgrammeItem>> {
    const baseline = await newestLocked(tx, projectId);
    if (baseline === null) return new Map();
    const t = baselineProgrammeItem;
    const rows = await tx
      .select({
        nodeId: t.wbsNodeId,
        plannedStart: t.plannedStart,
        plannedFinish: t.plannedFinish,
        totalFloatDays: t.totalFloatDays,
      })
      .from(t)
      .where(eq(t.baselineId, baseline.id));
    return new Map(rows.map(({ nodeId, ...item }) => [nodeId, item]));
  }

  async leafAttributes(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<Map<string, LeafAttributes>> {
    const rows = await tx
      .select({
        id: wbsProgressConfig.wbsNodeId,
        method: wbsProgressConfig.progressMethod,
        responsibleOrgId: wbsProgressConfig.responsibleOrgId,
        discipline: wbsProgressConfig.discipline,
        locationPath: locationNodes.path,
      })
      .from(wbsProgressConfig)
      .leftJoin(
        locationNodes,
        and(
          eq(locationNodes.id, wbsProgressConfig.lbsNodeId),
          eq(locationNodes.projectId, projectId),
        ),
      )
      .where(eq(wbsProgressConfig.projectId, projectId));
    return new Map(rows.map(({ id, ...attributes }) => [id, attributes]));
  }

  async activeWeights(tx: TenantTransaction, projectId: string): Promise<ActiveWeights | null> {
    const [set] = await tx
      .select({ id: progressWeightSet.id, versionNo: progressWeightSet.versionNo })
      .from(progressWeightSet)
      .where(
        and(eq(progressWeightSet.projectId, projectId), eq(progressWeightSet.status, 'active')),
      );
    if (set === undefined) return null;
    const rows = await tx
      .select({
        nodeId: progressWeight.wbsNodeId,
        weightBp: progressWeight.weightBp,
        nano: progressWeight.nano,
      })
      .from(progressWeight)
      .where(eq(progressWeight.weightSetId, set.id));
    return {
      versionNo: set.versionNo,
      byNode: new Map(rows.map(({ nodeId, ...weight }) => [nodeId, weight])),
    };
  }

  /**
   * The newest locked baseline and the plan in it of each of `nodeIds`. A planner's curve wins over
   * the dates of the programme item (design §3.3).
   */
  async lockedBaseline(
    tx: TenantTransaction,
    projectId: string,
    date: string,
    nodeIds: readonly string[],
  ): Promise<LockedBaseline | null> {
    const baseline = await newestLocked(tx, projectId);
    if (baseline === null) return null;
    const points = await curvePointsAround(tx, baseline.id, date, nodeIds);
    return planOf(tx, baseline, points, nodeIds);
  }

  /** The same plan with every point of every curve, for a series over many dates. */
  async baselinePlan(
    tx: TenantTransaction,
    projectId: string,
    nodeIds: readonly string[],
  ): Promise<LockedBaseline | null> {
    const baseline = await newestLocked(tx, projectId);
    if (baseline === null) return null;
    return planOf(tx, baseline, await curvePoints(tx, baseline.id), nodeIds);
  }

  /** The live values, from the derived row of each leaf (design DD-7). */
  async currentValues(tx: TenantTransaction, projectId: string): Promise<Map<string, LeafValue>> {
    const rows = await tx
      .select()
      .from(progressLeafCurrent)
      .where(eq(progressLeafCurrent.projectId, projectId));
    return new Map(rows.map((row) => [row.wbsNodeId, row]));
  }

  /**
   * The values as they stood for date `asOf`, from the ledger: per leaf the newest claim dated up
   * to then, and the newest accepting decision on such a claim. Probed node by node, so the cost
   * follows the number of nodes and not the length of the ledger.
   */
  async valuesAt(
    tx: TenantTransaction,
    projectId: string,
    asOf: string,
    nodeIds: readonly string[],
    // A frozen report counts decisions up to its cut-off, not only up to its data date (§3.6).
    decidedBy: string = asOf,
  ): Promise<Map<string, LeafValue>> {
    if (nodeIds.length === 0) return new Map();
    const node = sql`n.id`;
    const upTo = and(
      eq(progressEntry.projectId, projectId),
      eq(progressEntry.wbsNodeId, node),
      lte(progressEntry.asOfDate, asOf),
    );
    const result = await tx.execute<{
      nodeId: string;
      entryId: string;
      claimedPpm: number;
      certifiedPpm: number | null;
    }>(sql`
      select n.id as "nodeId", claim.id as "entryId", claim.claimed_ppm as "claimedPpm",
             decision.verified_ppm as "certifiedPpm"
      from unnest(${uuidArray(nodeIds)}) as n(id)
      cross join lateral (
        select ${progressEntry.id}, ${progressEntry.claimedPpm} from ${progressEntry}
        where ${upTo}
        order by ${newest(progressEntry.asOfDate)}, ${newest(progressEntry.entrySeq)}
        limit 1
      ) claim
      left join lateral (
        select ${progressVerification.verifiedPpm} from ${progressEntry}
        join ${progressVerification} on ${and(
          eq(progressVerification.projectId, projectId),
          eq(progressVerification.wbsNodeId, node),
          eq(progressVerification.entryId, progressEntry.id),
        )}
        where ${upTo} and ${progressVerification.verifiedPpm} is not null
          and ${takenBy(decidedBy)}
        order by ${newest(progressEntry.asOfDate)}, ${newest(progressEntry.entrySeq)},
                 ${newest(progressVerification.verifiedAt)}
        limit 1
      ) decision on true`);
    return new Map(
      result.rows.map(({ nodeId, entryId, ...value }) => [
        nodeId,
        { ...value, claimedEntryId: entryId, rowVersion: null },
      ]),
    );
  }
}

/** A decision taken by the end of `date`, on the clock of Dubai. */
function takenBy(date: string): SQL {
  return sql`${progressVerification.verifiedAt} < (${date}::date + 1)::timestamp at time zone 'Asia/Dubai'`;
}
