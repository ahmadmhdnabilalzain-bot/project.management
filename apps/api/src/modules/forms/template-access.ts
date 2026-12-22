import type { Principal } from '@pm/policy';

/**
 * Who the caller is, as far as template ownership goes (design forms-builder §2.3). On the company
 * routes the policy lets a person reach their own company's templates only (RULINGS 15).
 */

/**
 * Reads host membership from the principal's `hostTenant`, the field the policy reads to decide
 * whether a host role applies. It is the only source of `owner_is_host`.
 */
export const viewerOf = (principal: Pick<Principal, 'orgId' | 'hostTenant'>): Viewer => ({
  orgId: principal.orgId,
  isHost: principal.hostTenant === true,
});

/** The caller, as far as template ownership goes. */
export interface Viewer {
  readonly orgId: string;
  /** The caller's organisation is the host of the installation. */
  readonly isHost: boolean;
}
