import {
  BLOCKER_CHOICES_MAX_ACTIVITIES,
  BLOCKER_CHOICES_MAX_PLACES,
  type BlockerChoices,
} from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BlockerViewer } from './blocker.model.js';
import { may } from './blocker.visibility.js';

/**
 * What the form of a new blocker offers: names and codes only, so that a device may keep them for
 * a draft written without a signal. Row security bounds the tenant; the project is named here.
 */
export async function blockerChoices(
  tx: TenantTransaction,
  viewer: BlockerViewer,
): Promise<BlockerChoices> {
  const { projectId, principal } = viewer;
  // The same question the raise asks, so that nothing offered is refused for its place.
  const raisesAt = (locationPath: string | null) =>
    may(viewer, 'blocker:create', { locationPath, discipline: null });
  const places = (
    await tx
      .select({
        id: locationNodes.id,
        code: locationNodes.code,
        nameEn: locationNodes.nameEn,
        nameAr: locationNodes.nameAr,
        path: locationNodes.path,
      })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), isNull(locationNodes.deletedAt)))
      .orderBy(asc(locationNodes.path))
  )
    .filter((place) => raisesAt(place.path))
    .map(({ path: _path, ...place }) => place);
  const activities = await tx
    .select({
      id: wbsNodes.id,
      code: wbsNodes.code,
      nameEn: wbsNodes.nameEn,
      nameAr: wbsNodes.nameAr,
    })
    .from(wbsNodes)
    .where(
      and(
        eq(wbsNodes.projectId, projectId),
        eq(wbsNodes.nodeType, 'activity'),
        isNull(wbsNodes.deletedAt),
      ),
    )
    .orderBy(asc(wbsNodes.code))
    .limit(BLOCKER_CHOICES_MAX_ACTIVITIES + 1);
  const companies = await tx
    .selectDistinct({
      organisationId: organisations.id,
      nameEn: organisations.legalNameEn,
      nameAr: organisations.legalNameAr,
    })
    .from(participants)
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(asc(organisations.legalNameEn));
  return {
    organisationId: principal.orgId,
    locations: places.slice(0, BLOCKER_CHOICES_MAX_PLACES),
    locationsTruncated: places.length > BLOCKER_CHOICES_MAX_PLACES,
    locationRequired: !raisesAt(null),
    activities: activities.slice(0, BLOCKER_CHOICES_MAX_ACTIVITIES),
    activitiesTruncated: activities.length > BLOCKER_CHOICES_MAX_ACTIVITIES,
    companies,
  };
}
