/** The project and its appointed companies, read at the freeze to be sealed with the figures. */
import type { PartyType, SnapshotIdentity } from '@pm/contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { projects } from '../../../platform/database/schema/projects.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/**
 * The companies a report names. No subcontractor: the client side and the consultants are not told
 * of them, and every party of the project may read a report.
 */
const NAMED_PARTIES = [
  'developer',
  'pmc',
  'lead_consultant',
  'mep_consultant',
  'supervision_consultant',
  'main_contractor',
] as const satisfies readonly PartyType[];

export async function readIdentity(
  tx: TenantTransaction,
  projectId: string,
): Promise<SnapshotIdentity> {
  const [project] = await tx
    .select({
      name: projects.name,
      code: projects.code,
      plotNumber: projects.plotNumber,
      area: projects.area,
      permitReference: projects.permitReference,
      registrationReference: projects.registrationReference,
    })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined) throw new Error('The project of a freeze is gone.');
  const parties = await tx
    .select({
      organisationId: participants.organisationId,
      partyType: participants.partyType,
      nameEn: organisations.legalNameEn,
      nameAr: organisations.legalNameAr,
      tradeLicenceNo: organisations.tradeLicenceNo,
    })
    .from(participants)
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.partyType, [...NAMED_PARTIES]),
        inArray(participants.status, ['active', 'suspended']),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(asc(participants.partyType), asc(participants.organisationId));
  return { project, parties: parties as SnapshotIdentity['parties'] };
}
