import { decide, type Permission, type Principal } from '@pm/policy';
import { meetingContext } from '../site.resource.js';

/** What a role may do; which minutes it reaches is decided by the record grants. */
const allows =
  (permission: Permission) =>
  (principal: Principal, projectId: string): boolean =>
    decide({ principal, permission, resource: meetingContext(principal, projectId) }).effect ===
    'allow';

export const mayWriteMinutes = allows('minutes:create');
export const mayIssueMinutes = allows('minutes:issue');
/** Whether this person could approve, asked as the engine asks: as the assignee of an open step. */
export const mayApproveMinutes = (principal: Principal, projectId: string): boolean =>
  decide({
    principal,
    permission: 'minutes:approve',
    resource: {
      ...meetingContext(principal, projectId),
      workflow: { openStep: { assigneeUserIds: [principal.userId], assigneeRoleIds: [] } },
    },
  }).effect === 'allow';
export const mayViewMinutes = allows('minutes:view');
export const mayCommentOnMinutes = allows('minutes:comment');
