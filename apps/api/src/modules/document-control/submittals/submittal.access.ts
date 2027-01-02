import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import { takesStep } from './domain/review-chain.js';
import type { SubmittalAccess, SubmittalAttributes } from './submittal.model.js';

/** The policy resource of a submittal, or of one about to be created (no `id`). */
export function submittalResourceOf(
  principal: Principal,
  projectId: string,
  record: SubmittalAttributes,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: record.ownerOrgId,
    ...(record.id === undefined ? {} : { id: record.id }),
    ...(record.createdBy ? { createdBy: record.createdBy } : {}),
    ...(record.disciplineCode === null ? {} : { discipline: record.disciplineCode }),
    ...(record.locationPath === null ? {} : { locationPath: record.locationPath }),
  };
}

/**
 * A company reads a submittal because it holds a grant on it (row security decides that), so for
 * reading the caller's organisation is an assigned one. Writing is for the owning company alone,
 * so no grant is passed and the own-organisation condition applies.
 */
export function submittalAccess(principal: Principal, projectId: string): SubmittalAccess {
  const allows = (permission: Permission, resource: ResourceContext): boolean =>
    decide({ principal, permission, resource }).effect === 'allow';
  const own = (record: SubmittalAttributes) => record.ownerOrgId === principal.orgId;
  return {
    mayView: (record) =>
      allows('submittal:view', {
        ...submittalResourceOf(principal, projectId, record),
        assignedOrgId: principal.orgId,
      }),
    mayCreate: (record) =>
      own(record) && allows('submittal:create', submittalResourceOf(principal, projectId, record)),
    maySubmit: (record) =>
      own(record) && allows('submittal:submit', submittalResourceOf(principal, projectId, record)),
    mayClose: (record) =>
      own(record) && allows('submittal:close', submittalResourceOf(principal, projectId, record)),
    mayDecide: (record, permission) =>
      allows(permission as Permission, {
        ...submittalResourceOf(principal, projectId, record),
        assignedOrgId: principal.orgId,
      }),
    takesStep: (kind, stepKey) =>
      takesStep(
        kind,
        stepKey,
        principal.assignments.map((assignment) => assignment.roleId),
      ),
    mayEdit: (record) =>
      own(record) && allows('submittal:edit', submittalResourceOf(principal, projectId, record)),
  };
}
