import { decide, type Principal } from '@pm/policy';
import { meetingContext } from '../site.resource.js';

/** What a role may do; which meetings it reaches is decided by the record grants. */
export const mayViewMeetings = (principal: Principal, projectId: string): boolean =>
  decide({
    principal,
    permission: 'meeting:view',
    resource: meetingContext(principal, projectId),
  }).effect === 'allow';
