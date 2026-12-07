/**
 * Who is acting, for which tenant. Services take it explicitly until
 * authentication (ADR-0011) resolves it from the session. `actorUserId` is
 * stored as created_by / updated_by and must be a user of `tenantId`.
 */
export interface RequestContext {
  readonly tenantId: string;
  readonly actorUserId: string | null;
}
