/**
 * Who is acting and for which tenant. Passed explicitly to every service
 * method: there is no HTTP layer or auth yet, so nothing is read from ambient
 * state. The tenant id selects the row-level-security scope.
 */
export interface RequestContext {
  readonly tenantId: string;
  readonly actorUserId: string;
}
