import { and, desc, eq, gt, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  baselineProgramme,
  locationNodes,
  participants,
  plannedCurveOverride,
  progressEntry,
  progressLeafCurrent,
  progressVerification,
  progressWeight,
  progressWeightSet,
  wbsNodes,
  wbsProgressConfig,
} from '../../platform/database/schema/index.js';
import type { PartyTypeId } from '../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ViewNode } from './progress-view.js';

export interface LeafAttributes {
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

export interface ActiveWeights {
  readonly versionNo: number;
  readonly byNode: ReadonlyMap<string, { readonly weightBp: number; readonly nano: bigint | null }>;
}

export interface LockedBaseline {
  readonly versionNo: number;
  readonly curves: ReadonlyMap<string, readonly { readonly date: string; readonly ppm: number }[]>;
}

const MAIN_CONTRACTOR: PartyTypeId = 'main_contractor';

/**
 * Reads of the overview and the node list. Every method runs inside the caller's `withScope`
 * transaction, so row-level security bounds it to one tenant and project.
 */
/** Newest first with NULLS LAST, as the ledger indexes are built: plain DESC would sort again. */
const newest = (column: AnyPgColumn) => sql`${column} desc nulls last`;

/**
 * Of each node's curve only what fixes its value on `date`: the last point up to it and the first
 * one after it. Two index probes per node, however long the curve is.
 */
async function curvePointsAround(
  tx: TenantTransaction,
  baselineId: string,
  date: string,
  nodeIds: readonly string[],
): Promise<{ wbsNodeId: string; pointDate: string; plannedPpm: number }[]> {
  if (nodeIds.length === 0) return [];
  const t = plannedCurveOverride;
  const node = sql`n.id`;
  const result = await tx.execute<{ wbsNodeId: string; pointDate: string; plannedPpm: number }>(sql`
    select p.wbs_node_id as "wbsNodeId", p.point_date::text as "pointDate",
           p.planned_ppm as "plannedPpm"
    from unnest(${uuidArray(nodeIds)}) as n(id)
    cross join lateral (
      (select ${t.wbsNodeId}, ${t.pointDate}, ${t.plannedPpm} from ${t}
       where ${and(eq(t.baselineId, baselineId), eq(t.wbsNodeId, node), lte(t.pointDate, date))}
       order by ${t.pointDate} desc limit 1)
      union all
      (select ${t.wbsNodeId}, ${t.pointDate}, ${t.plannedPpm} from ${t}
       where ${and(eq(t.baselineId, baselineId), eq(t.wbsNodeId, node), gt(t.pointDate, date))}
       order by ${t.pointDate} asc limit 1)
    ) p
    order by p.point_date`);
  return result.rows;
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
      })
      .from(wbsNodes)
      .where(and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.deletedAt)));
  }

  async leafAttributes(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<Map<string, LeafAttributes>> {
    const rows = await tx
      .select({
        id: wbsProgressConfig.wbsNodeId,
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

  /** The record-only organisations `actorOrgId` acts for as active main contractor (RULINGS §14). */
  async recordOnlyOversight(
    tx: TenantTransaction,
    projectId: string,
    actorOrgId: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        accessMode: participants.accessMode,
        partyType: participants.partyType,
        status: participants.status,
      })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)));
    const isContractor = rows.some(
      (row) =>
        row.organisationId === actorOrgId &&
        row.partyType === MAIN_CONTRACTOR &&
        row.status === 'active',
    );
    if (!isContractor) return new Set();
    return new Set(
      rows
        .filter((row) => row.accessMode === 'record_only' && row.status !== 'removed')
        .map((row) => row.organisationId),
    );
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

  async lockedBaseline(
    tx: TenantTransaction,
    projectId: string,
    date: string,
    nodeIds: readonly string[],
  ): Promise<LockedBaseline | null> {
    const [baseline] = await tx
      .select({ id: baselineProgramme.id, versionNo: baselineProgramme.versionNo })
      .from(baselineProgramme)
      .where(and(eq(baselineProgramme.projectId, projectId), isNotNull(baselineProgramme.lockedAt)))
      .orderBy(desc(baselineProgramme.versionNo))
      .limit(1);
    if (baseline === undefined) return null;
    const curves = new Map<string, { date: string; ppm: number }[]>();
    for (const point of await curvePointsAround(tx, baseline.id, date, nodeIds)) {
      const curve = curves.get(point.wbsNodeId) ?? [];
      curve.push({ date: point.pointDate, ppm: point.plannedPpm });
      curves.set(point.wbsNodeId, curve);
    }
    return { versionNo: baseline.versionNo, curves };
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
