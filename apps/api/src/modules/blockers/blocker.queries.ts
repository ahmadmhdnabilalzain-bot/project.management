import { and, eq, inArray, isNotNull, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { notInDisciplines, sameDiscipline } from '../../platform/database/discipline-key.sql.js';
import { blockers, locationNodes } from '../../platform/database/schema/index.js';
import type { BlockerFilter, SourceKey } from './blocker.repository.js';
import type { BlockerVisibility, VisiblePlaces } from './blocker.visibility.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { OpenBlocker } from './blocker.model.js';

/** The organisation half of the visibility contract (design section 3). */
export function partyReach(orgId: string, oversees: boolean): SQL | undefined {
  if (oversees) return undefined;
  return or(
    eq(blockers.ownerOrgId, orgId),
    eq(blockers.blockedOrgId, orgId),
    eq(blockers.blockingOrgId, orgId),
    eq(blockers.proxyOrgId, orgId),
  );
}

/** One discipline's rows at the places it is visible; nothing when it is visible nowhere. */
function within(discipline: SQL | undefined, places: VisiblePlaces): SQL | undefined {
  const at = [
    ...(places.locationIds.length > 0
      ? [inArray(blockers.locationId, [...places.locationIds])]
      : []),
    ...(places.unlocated ? [isNull(blockers.locationId)] : []),
  ];
  return at.length === 0 ? sql`false` : and(discipline, or(...at));
}

export function visible(projectId: string, visibility: BlockerVisibility): SQL | undefined {
  const { own, other, undisciplined } = visibility;
  const another = and(
    isNotNull(blockers.discipline),
    own.size === 0 ? undefined : notInDisciplines(blockers.discipline, [...own.keys()]),
  );
  return and(
    eq(blockers.projectId, projectId),
    partyReach(visibility.orgId, visibility.oversees),
    or(
      within(isNull(blockers.discipline), undisciplined),
      ...[...own].map(([code, places]) =>
        within(sameDiscipline(blockers.discipline, code), places),
      ),
      within(another, other),
    ),
  );
}

/**
 * The place itself and every place under it, told by the stored path. Both are read in the scope
 * of the blockers, so another project's place matches nothing.
 */
function atOrUnder(locationId: string): SQL {
  return sql`${blockers.locationId} in (
    select below.id from ${locationNodes} below
    join ${locationNodes} top on top.id = ${locationId}
      and below.project_id = top.project_id
      and (below.path = top.path or starts_with(below.path, top.path || '/')))`;
}

export function matching(orgId: string, filter: BlockerFilter): SQL | undefined {
  const { after, role } = filter;
  const eqIf = (column: AnyPgColumn, value: string | undefined): SQL | undefined =>
    value === undefined ? undefined : eq(column, value);
  return and(
    role === 'blocked'
      ? or(eq(blockers.blockedOrgId, orgId), eq(blockers.ownerOrgId, orgId))
      : undefined,
    role === 'blocking'
      ? or(eq(blockers.blockingOrgId, orgId), eq(blockers.proxyOrgId, orgId))
      : undefined,
    eqIf(blockers.status, filter.status),
    eqIf(blockers.blockingOrgId, filter.blockingOrgId),
    eqIf(blockers.blockedOrgId, filter.blockedOrgId),
    filter.locationId === undefined ? undefined : atOrUnder(filter.locationId),
    filter.discipline === undefined
      ? undefined
      : sameDiscipline(blockers.discipline, filter.discipline),
    eqIf(blockers.wbsNodeId, filter.wbsNodeId),
    eqIf(blockers.sourceKind, filter.sourceKind),
    eqIf(blockers.causeClass, filter.causeClass),
    filter.neededBefore === undefined ? undefined : lt(blockers.neededBy, filter.neededBefore),
    filter.lateOn === undefined
      ? undefined
      : and(eq(blockers.status, 'open'), lt(blockers.neededBy, filter.lateOn)),
    after === undefined
      ? undefined
      : or(
          sql`${blockers.createdAt} < ${after.at}::timestamptz`,
          and(sql`${blockers.createdAt} = ${after.at}::timestamptz`, lt(blockers.id, after.id)),
        ),
  );
}

export function openSource(key: SourceKey): SQL | undefined {
  return and(
    eq(blockers.sourceKind, key.sourceKind),
    eq(blockers.sourceRefType, key.sourceRefType),
    eq(blockers.sourceRefId, key.sourceRefId),
    eq(blockers.ownerOrgId, key.ownerOrgId),
    eq(blockers.blockedOrgId, key.blockedOrgId),
    key.blockingOrgId === undefined ? undefined : eq(blockers.blockingOrgId, key.blockingOrgId),
    inArray(blockers.status, ['open', 'resolved']),
    isNull(blockers.deletedAt),
  );
}

/** The visible open blockers on the nodes, by reference. */
export async function openBlockersOn(
  tx: TenantTransaction,
  projectId: string,
  visibility: BlockerVisibility,
  wbsNodeIds: readonly string[],
): Promise<readonly OpenBlocker[]> {
  if (wbsNodeIds.length === 0) return [];
  const rows = await tx
    .select({
      id: blockers.id,
      ref: blockers.ref,
      wbsNodeId: blockers.wbsNodeId,
      titleEn: blockers.titleEn,
      titleAr: blockers.titleAr,
    })
    .from(blockers)
    .where(
      and(
        visible(projectId, visibility),
        eq(blockers.status, 'open'),
        isNull(blockers.deletedAt),
        inArray(blockers.wbsNodeId, [...wbsNodeIds]),
      ),
    )
    .orderBy(blockers.ref);
  return rows.flatMap((row) =>
    row.wbsNodeId === null ? [] : [{ ...row, wbsNodeId: row.wbsNodeId }],
  );
}
