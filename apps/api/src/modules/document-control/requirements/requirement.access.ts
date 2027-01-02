/** Who may write the requirements of which trade. Reading needs the permission alone. */
import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** The assignment that gives the permission must also reach the trade of the system. */
export function requirementWriter(
  principal: Principal,
  projectId: string,
  permission: Permission,
): (disciplineCode: string) => void {
  return (disciplineCode) => {
    const resource = {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      assignedOrgId: principal.orgId,
      discipline: disciplineCode,
    };
    if (decide({ principal, permission, resource }).effect === 'allow') return;
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      'Your role does not reach the discipline of this system.',
    );
  };
}
