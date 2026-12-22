import type { PrincipalRequest } from './request-principal.js';

/** Injection token of the `PrincipalSource`. */
export const PRINCIPAL_SOURCE = Symbol('PRINCIPAL_SOURCE');

/**
 * Who is calling, asked by `PolicyGuard` before it decides. The auth-session module provides it,
 * so the platform imports no module and no order of guards matters.
 */
export interface PrincipalSource {
  /**
   * Sets `request.principal` for a signed-in caller, and `request.scope` on a project route, or
   * throws the 401, 403 or 404 that answers the request. A request with no credentials is left
   * without a principal. `ownData` marks a route that names no project (the caller's own data or a
   * shared reference list): its principal holds no role, only the company the person acts for.
   */
  authenticate(request: PrincipalRequest, route: { readonly ownData: boolean }): Promise<void>;

  /** Writes the audit record of a read with effects (download, export) by a suspended party. */
  recordSuspendedRead(request: PrincipalRequest, permission: string): Promise<void>;
}
