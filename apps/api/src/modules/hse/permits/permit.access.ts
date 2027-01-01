/** Which permits a caller sees at all, before the policy narrows by place. */
import type { Principal } from '@pm/policy';
import { type Judged, may } from '../hse.access.js';

/** Before it is sent, a permit is its company's own draft. */
export const canSee = (
  principal: Principal,
  projectId: string,
  permit: Judged & { readonly status: string },
): boolean =>
  (permit.ownerOrgId === principal.orgId || permit.status !== 'requested') &&
  may(principal, projectId, 'ptw:view', permit);
