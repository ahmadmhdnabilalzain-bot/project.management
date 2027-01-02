/** Who may take a step of a certificate beyond what the permission alone says. */
import type { Permission, RoleId } from '@pm/policy';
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
