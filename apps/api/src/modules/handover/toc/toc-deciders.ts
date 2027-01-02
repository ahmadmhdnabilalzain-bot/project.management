/** Who may take a step of a certificate beyond what the permission alone says. */
import type { Permission, Principal, RoleId } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ProjectCompanies } from '../handover.parties.js';
import type { CloseoutDeciders } from '../review/closeout-deciders.js';
import type { StoredToc } from './toc.repository.js';

/**
 * The resident engineer inspects and recommends. The lead design manager does so only where no
 * supervision consultant is appointed.
 */
export function inspectorRoles(companies: ProjectCompanies): readonly RoleId[] {
  return companies.supervisionAppointed()
    ? ['resident_engineer']
    : ['resident_engineer', 'lead_consultant_design_manager'];
}

/** Whether the caller is one who dates the completion: an inspector of the consultant named. */
export function mayDate(
  principal: Principal,
  companies: ProjectCompanies,
  row: StoredToc,
): boolean {
  const roles = inspectorRoles(companies);
  return (
    principal.orgId === row.consultantOrgId &&
    !companies.isContractorSide(principal.orgId) &&
    principal.assignments.some((one) => roles.includes(one.roleId))
  );
}

/**
 * Whether the person may still inspect and recommend. The engine fixes who may act when the step
 * opens, and a supervision consultant can be appointed after that.
 */
export async function stillInspects(
  tx: TenantTransaction,
  deciders: Pick<CloseoutDeciders, 'of'>,
  row: StoredToc,
  { companies, userId }: { readonly companies: ProjectCompanies; readonly userId: string },
): Promise<boolean> {
  if (row.consultantOrgId === null) return false;
  const inspectors = await deciders.of(tx, {
    tenantId: row.tenantId,
    projectId: row.projectId,
    organisationId: row.consultantOrgId,
    permission: 'toc:review',
    record: { ownerOrgId: row.requesterOrgId, disciplineCode: null },
    roles: inspectorRoles(companies),
  });
  return inspectors.includes(userId);
}

/**
 * Whether somebody could still certify if `barred` recommended this round or an earlier one: who
 * recommends never certifies, so a recommendation that leaves nobody would strand the certificate.
 */
export async function certifierRemains(
  tx: TenantTransaction,
  deciders: Pick<CloseoutDeciders, 'of'>,
  row: StoredToc,
  barred: ReadonlySet<string>,
): Promise<boolean> {
  if (row.issuerOrgId === null) return false;
  const permission: Permission = row.issuerKind === 'employer' ? 'toc:approve' : 'toc:certify';
  const certifiers = await deciders.of(tx, {
    tenantId: row.tenantId,
    projectId: row.projectId,
    organisationId: row.issuerOrgId,
    permission,
    record: { ownerOrgId: row.requesterOrgId, disciplineCode: null },
  });
  return certifiers.some((userId) => !barred.has(userId));
}
