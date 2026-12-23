import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import type { RfiAccess, RfiAttributes } from './rfi.model.js';

/** The policy resource of a request, or of one about to be created (no `id`). */
export function rfiResourceOf(
  principal: Principal,
  projectId: string,
  record: Omit<RfiAttributes, 'addressedOrgId'>,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: record.ownerOrgId,
    ...(record.id === undefined ? {} : { id: record.id }),
    ...(record.createdBy ? { createdBy: record.createdBy } : {}),
    discipline: record.disciplineCode,
    ...(record.locationPath === null ? {} : { locationPath: record.locationPath }),
  };
}

/**
 * A company reads a request because it holds a grant on it (row security decides that), so for
 * reading and answering the caller's organisation is an assigned one. Everything else is for the
 * company that asks.
 */
export function rfiAccess(principal: Principal, projectId: string): RfiAccess {
  const allows = (permission: Permission, resource: ResourceContext): boolean =>
    decide({ principal, permission, resource }).effect === 'allow';
  const own = (record: RfiAttributes, permission: Permission) =>
    record.ownerOrgId === principal.orgId &&
    allows(permission, rfiResourceOf(principal, projectId, record));
  const assigned = (record: RfiAttributes, permission: Permission) =>
    allows(permission, {
      ...rfiResourceOf(principal, projectId, record),
      assignedOrgId: principal.orgId,
    });
  return {
    mayView: (record) => assigned(record, 'rfi:view'),
    mayCreate: (record) => own(record, 'rfi:create'),
    mayEdit: (record) => own(record, 'rfi:edit'),
    maySubmit: (record) => own(record, 'rfi:submit'),
    mayClose: (record) => own(record, 'rfi:close'),
    mayReopen: (record) => own(record, 'rfi:reopen'),
    mayRespond: (record) =>
      record.addressedOrgId === principal.orgId && assigned(record, 'rfi:respond'),
  };
}
