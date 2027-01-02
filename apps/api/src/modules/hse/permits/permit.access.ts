/** Which permits a caller sees at all, before the policy narrows by place. */
import type { Principal } from '@pm/policy';
import { type Judged, may } from '../hse.access.js';

/**
 * Before it is sent, a permit is its company's own draft. "Sent" is that an approval was started:
 * the status does not tell, because the sweep ends a draft nobody sent as well.
 */
export const canSee = (
  principal: Principal,
  projectId: string,
  permit: Judged & { readonly workflowInstanceId: string | null },
): boolean =>
  (permit.ownerOrgId === principal.orgId || permit.workflowInstanceId !== null) &&
  may(principal, projectId, 'ptw:view', permit);
