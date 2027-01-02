/** Which permits a caller sees at all, before the policy narrows by place. */
import type { Principal } from '@pm/policy';
import { type Judged, may } from '../hse.access.js';

/**
 * The reading under which the caller holds every one of `permissions` on this permit: what a
 * policy that takes one resource, such as the one for files, is handed.
 */
export function readingFor(
  principal: Principal,
  projectId: string,
  record: Judged,
  permissions: readonly Permission[],
): ResourceContext {
  const all = readings(principal, projectId, record);
  const holds = (resource: ResourceContext) =>
    permissions.every(
      (permission) => decide({ principal, permission, resource }).effect === 'allow',
    );
  // None: the first reading, under which the policy then refuses.
  return all.find(holds) ?? all[0];
}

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
