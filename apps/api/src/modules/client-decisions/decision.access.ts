import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import type { DecisionAccess, DecisionAttributes } from './decision.model.js';

function resourceOf(
  principal: Principal,
  projectId: string,
  record: DecisionAttributes,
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
 * A company reads a decision because it holds a grant on it (row security decides that), so for
 * reading the caller's organisation is an assigned one. Writing is for the company that asks.
 */
export function decisionAccess(principal: Principal, projectId: string): DecisionAccess {
  const allows = (permission: Permission, resource: ResourceContext): boolean =>
    decide({ principal, permission, resource }).effect === 'allow';
  const own = (record: DecisionAttributes, permission: Permission) =>
    record.ownerOrgId === principal.orgId &&
    allows(permission, resourceOf(principal, projectId, record));
  return {
    mayView: (record) =>
      allows('client_decision:view', {
        ...resourceOf(principal, projectId, record),
        assignedOrgId: principal.orgId,
      }),
    mayCreate: (record) => own(record, 'client_decision:create'),
    mayEdit: (record) => own(record, 'client_decision:edit'),
    organisationId: principal.orgId,
    maySubmit: (record) => own(record, 'client_decision:submit'),
    mayWithdraw: (record) => own(record, 'client_decision:close'),
    maySupersede: (record) => own(record, 'client_decision:create'),
    mayAnswer: (record) =>
      allows('client_decision:approve', {
        ...resourceOf(principal, projectId, record),
        assignedOrgId: principal.orgId,
      }),
  };
}

const first = (list: 'all' | readonly string[] | undefined): string | null =>
  list === undefined || list === 'all' ? null : (list[0] ?? null);

/**
 * The guard's question on every decision route: does the caller hold this permission on some
 * decision of the project at all. Which ones it reaches is decided by the service.
 */
export function decisionRouteResource(permission: Permission): ResourceResolver {
  return (request: PrincipalRequest) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) return undefined;
    const reachable = principal.assignments.map((assignment): ResourceContext => {
      const discipline = first(assignment.disciplines);
      const locationPath = first(assignment.locationPrefixes);
      return {
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        assignedOrgId: principal.orgId,
        ...(discipline === null ? {} : { discipline }),
        ...(locationPath === null ? {} : { locationPath }),
      };
    });
    return (
      reachable.find(
        (resource) => decide({ principal, permission, resource }).effect === 'allow',
      ) ?? reachable[0]
    );
  };
}
