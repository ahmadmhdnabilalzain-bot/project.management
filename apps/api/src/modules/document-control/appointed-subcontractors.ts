import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  contractParty,
  organisations,
  participants,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * The subcontractors this company appointed on the project, by the contract register, by name. A
 * subcontractor is on record without a login (L-061); who appointed it is its contract.
 */
export async function appointedSubcontractors(
  tx: TenantTransaction,
  projectId: string,
  employerOrgId: string,
): Promise<readonly { readonly organisationId: string; readonly name: string }[]> {
  const employed = alias(contractParty, 'employed');
  const employing = alias(contractParty, 'employing');
  const appointee = alias(participants, 'appointee');
  const employer = alias(participants, 'employer');
  return tx
    .selectDistinct({ organisationId: appointee.organisationId, name: organisations.legalNameEn })
    .from(employed)
    .innerJoin(
      employing,
      and(eq(employing.contractId, employed.contractId), eq(employing.role, 'employer')),
    )
    .innerJoin(appointee, eq(appointee.id, employed.participantId))
    .innerJoin(employer, eq(employer.id, employing.participantId))
    .innerJoin(organisations, eq(organisations.id, appointee.organisationId))
    .where(
      and(
        eq(employed.role, 'contractor'),
        eq(appointee.projectId, projectId),
        eq(appointee.status, 'active'),
        inArray(appointee.partyType, ['nominated_subcontractor', 'domestic_subcontractor']),
        sql`${appointee.deletedAt} is null`,
        eq(employer.organisationId, employerOrgId),
      ),
    )
    .orderBy(asc(organisations.legalNameEn), asc(appointee.organisationId));
}
