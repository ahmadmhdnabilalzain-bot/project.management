import { decide, type Permission, type Principal, ROLE_GRANTS, ROLE_IDS } from '@pm/policy';
import { meetingContext } from '../site.resource.js';

export const rolesHolding = (permission: Permission): string[] =>
  ROLE_IDS.filter((role) => ROLE_GRANTS[role].permissions.includes(permission));

/** What a role may do; which actions it reaches is decided by the record grants. */
const allows =
  (permission: Permission) =>
  (principal: Principal, projectId: string): boolean =>
    decide({ principal, permission, resource: meetingContext(principal, projectId) }).effect ===
    'allow';

export const mayViewActions = allows('meeting_action:view');
export const mayReportActions = allows('meeting_action:edit');
export const mayDecideActions = allows('meeting_action:close');
/** Who answers for the company's actions, and so may report one named to a colleague. */
export const mayAssignActions = allows('meeting_action:assign');

interface Named {
  readonly assigneeOrgId: string;
  readonly assigneeUserId: string | null;
  readonly checkOrgId: string;
  readonly checkerUserId: string | null;
}

/** The action is the person's to report: their company acts, and it names them or nobody. */
export const reportsFor = (principal: Principal, projectId: string, action: Named): boolean =>
  action.assigneeOrgId === principal.orgId &&
  mayReportActions(principal, projectId) &&
  (action.assigneeUserId === null ||
    action.assigneeUserId === principal.userId ||
    mayAssignActions(principal, projectId));

/** The same for the checking company: the person named, or who answers for its actions. */
export const checksFor = (principal: Principal, projectId: string, action: Named): boolean =>
  action.checkOrgId === principal.orgId &&
  mayDecideActions(principal, projectId) &&
  (action.checkerUserId === null ||
    action.checkerUserId === principal.userId ||
    mayAssignActions(principal, projectId));
