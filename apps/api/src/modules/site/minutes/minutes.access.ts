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
