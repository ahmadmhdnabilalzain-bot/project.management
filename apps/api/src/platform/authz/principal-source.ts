import type { PrincipalRequest } from './request-principal.js';

/** Injection token of the `PrincipalSource`. */
export const PRINCIPAL_SOURCE = Symbol('PRINCIPAL_SOURCE');

/** What the route is about. Neither flag: a project route, which names its project. */
export interface RouteKind {
  readonly ownData: boolean;
  /** Declared with `@CompanyRoute`: the source also sets `request.company`. */
  readonly company: boolean;
  /**
   * A shared reference list is judged: it is read, or a company route's refusals follow it. The
   * source also gives the roles that may open the list.
   */
  readonly reference: boolean;
  /**
   * Declared with `@BidderRoute`: the principal is the person and the company they act for, with
   * no seat, whether or not that company is on the project.
   */
  readonly bidder: boolean;
}

/**
 * Who is calling, asked by `PolicyGuard` before it decides. The auth-session module provides it,
 * so the platform imports no module and no order of guards matters.
 */
export interface PrincipalSource {
  /**
   * Sets `request.principal` for a signed-in caller, and `request.scope` on a project route, or
   * throws the 401, 403 or 404 that answers the request. A request with no credentials is left
   * without a principal. `ownData` marks a route over the caller's own data: its principal holds no
   * role, only the company the person acts for. For `reference`, see `RouteKind`.
   */
  authenticate(request: PrincipalRequest, route: RouteKind): Promise<void>;

  /** Writes the audit record of a read with effects (download, export) by a suspended party. */
  recordSuspendedRead(request: PrincipalRequest, permission: string): Promise<void>;
}
