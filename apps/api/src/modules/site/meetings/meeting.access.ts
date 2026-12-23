import { decide, type Permission, type Principal } from '@pm/policy';
import { meetingContext } from '../site.resource.js';

/** What a role may do; which meetings it reaches is decided by the record grants. */
const allows =
  (permission: Permission) =>
  (principal: Principal, projectId: string): boolean =>
    decide({ principal, permission, resource: meetingContext(principal, projectId) }).effect ===
    'allow';

export const mayViewMeetings = allows('meeting:view');
/** A seat that can act on a meeting for a company that has no login of its own. */
export const mayLookAfterMeetings = allows('meeting:edit');
