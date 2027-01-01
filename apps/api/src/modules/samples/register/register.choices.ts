/** The companies and places of a project, for the register's filters and forms. */
import type { ApprovedSampleChoices } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { participants } from '../../../platform/database/schema/index.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

const MAX_LISTED_PLACES = 500;

export async function readChoices(
  tx: TenantTransaction,
  projectId: string,
): Promise<ApprovedSampleChoices> {
  const companies = await tx
    .selectDistinct({
      id: organisations.id,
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
    .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
  const places = await tx
    .select({
      id: locationNodes.id,
      code: locationNodes.code,
      nameEn: locationNodes.nameEn,
      nameAr: locationNodes.nameAr,
      depth: locationNodes.depth,
    })
    .from(locationNodes)
    .where(and(eq(locationNodes.projectId, projectId), isNull(locationNodes.deletedAt)))
    .orderBy(asc(locationNodes.path), asc(locationNodes.id))
    .limit(MAX_LISTED_PLACES + 1);
  return {
    companies,
    locations: places.slice(0, MAX_LISTED_PLACES),
    truncated: places.length > MAX_LISTED_PLACES,
  };
}
