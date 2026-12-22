import { and, eq, inArray, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { blockers } from '../../platform/database/schema/index.js';
import type { BlockerFilter, SourceKey } from './blocker.repository.js';
import type { BlockerVisibility } from './blocker.visibility.js';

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

export function visible(projectId: string, visibility: BlockerVisibility): SQL | undefined {
  const places = [
    ...(visibility.locationIds.length > 0
      ? [inArray(blockers.locationId, [...visibility.locationIds])]
      : []),
    ...(visibility.unlocated ? [isNull(blockers.locationId)] : []),
  ];
  return and(
    eq(blockers.projectId, projectId),
    partyReach(visibility.orgId, visibility.oversees),
    places.length > 0 ? or(...places) : sql`false`,
  );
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
    eqIf(blockers.locationId, filter.locationId),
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
          lt(blockers.createdAt, after.createdAt),
          and(eq(blockers.createdAt, after.createdAt), lt(blockers.id, after.id)),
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
    eq(blockers.blockingOrgId, key.blockingOrgId),
    inArray(blockers.status, ['open', 'resolved']),
    isNull(blockers.deletedAt),
  );
}
