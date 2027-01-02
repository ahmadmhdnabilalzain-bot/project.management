import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import type { CorrespondenceAccess, CorrespondenceAttributes } from './correspondence.model.js';

/** The policy resource of a record, or of one about to be created (no `id`). */
function resourceOf(
  principal: Principal,
  projectId: string,
  record: CorrespondenceAttributes,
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
 * A company reads a record because it holds a grant on it (row security decides that), so for
 * reading, confirming and answering the caller's organisation is an assigned one. Writing it is
 * for the company that writes.
 */
export function correspondenceAccess(
  principal: Principal,
  projectId: string,
): CorrespondenceAccess {
  const allows = (permission: Permission, resource: ResourceContext): boolean =>
    decide({ principal, permission, resource }).effect === 'allow';
  const own = (record: CorrespondenceAttributes, permission: Permission) =>
    record.ownerOrgId === principal.orgId &&
    allows(permission, resourceOf(principal, projectId, record));
  const assigned = (record: CorrespondenceAttributes, permission: Permission) =>
    allows(permission, {
      ...resourceOf(principal, projectId, record),
      assignedOrgId: principal.orgId,
    });
  const toUs = (record: CorrespondenceAttributes, permission: Permission) =>
    record.addressedOrgId === principal.orgId && assigned(record, permission);
  return {
    orgId: principal.orgId,
    mayView: (record) => assigned(record, 'correspondence:view'),
    mayCreate: (record) => own(record, 'correspondence:create'),
    mayEdit: (record) => own(record, 'correspondence:edit'),
    maySend: (record) => own(record, 'correspondence:send'),
    mayAcknowledge: (record) => toUs(record, 'correspondence:acknowledge'),
    mayReply: (record) => toUs(record, 'correspondence:create'),
  };
}
