import type { Principal } from '@pm/policy';
import { holdsOnSomeRecord } from '../route-resource.js';

export {
  holdsOnSomeRecord as holdsOnSomeRequest,
  recordRouteResource as rfiRouteResource,
} from '../route-resource.js';

/** Whether the person may answer any request of the project at all. */
export const mayAnswerSomething = (principal: Principal, projectId: string): boolean =>
  principal.suspended !== true && holdsOnSomeRecord(principal, projectId, 'rfi:respond');
