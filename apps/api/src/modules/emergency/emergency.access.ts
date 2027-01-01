import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { decide, type Principal } from '@pm/policy';
import { emergencyForbidden, emergencyNotFound } from './emergency.errors.js';
import type { EmergencyCompany, EmergencyRepository } from './emergency.repository.js';
import { EDIT, treeResource } from './emergency.resource.js';

export interface EmergencyViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

/** The site is the main or enabling contractor's: they keep the tree (design section 4). */
const EDITING_PARTIES: readonly string[] = ['main_contractor', 'enabling_contractor'];

export interface Standing {
  readonly mayEdit: boolean;
  readonly companies: readonly EmergencyCompany[];
}

/** The caller's part in the project: none answers `404`, as an unknown project does. */
export async function standingOf(
  repository: EmergencyRepository,
  tx: TenantTransaction,
  { principal, projectId }: EmergencyViewer,
): Promise<Standing> {
  const companies = await repository.companies(tx, projectId);
  const own = companies.find(
    (company) => company.organisationId === principal.orgId && company.accessMode === 'user',
  );
  if (own === undefined) throw emergencyNotFound();
  const decision = decide({
    principal,
    permission: EDIT,
    resource: treeResource(principal, projectId),
  });
  return {
    mayEdit:
      own.status === 'active' &&
      EDITING_PARTIES.includes(own.partyType) &&
      decision.effect === 'allow',
    companies,
  };
}

export function assertMayEdit(standing: Standing): void {
  if (!standing.mayEdit) throw emergencyForbidden();
}
