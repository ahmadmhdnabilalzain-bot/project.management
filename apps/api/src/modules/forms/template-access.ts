import type { Principal } from '@pm/policy';

/**
 * Whose a form template is, and who may see it (design forms-builder §2.3). Managing a template is
 * narrower than seeing it: the policy limits every change to the owning organisation (A2).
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

export interface TemplateOwner {
  readonly ownerOrgId: string;
  readonly ownerIsHost: boolean;
}

/** The host's templates are everyone's; a guest's are its own and the host's to read. */
export const maySee = (viewer: Viewer, owner: TemplateOwner): boolean =>
  owner.ownerIsHost || viewer.isHost || owner.ownerOrgId === viewer.orgId;
