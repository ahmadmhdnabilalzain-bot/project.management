import { BLOCKER_CHOICES_MAX_ACTIVITIES, type BlockerChoices } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { organisations, participants, wbsNodes } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * What the form of a new blocker offers: names and codes only, so that a device may keep them for
 * a draft written without a signal. Row security bounds the tenant; the project is named here.
 */
export async function blockerChoices(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<BlockerChoices> {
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
    organisationId,
    activities: activities.slice(0, BLOCKER_CHOICES_MAX_ACTIVITIES),
    activitiesTruncated: activities.length > BLOCKER_CHOICES_MAX_ACTIVITIES,
    companies,
  };
}
