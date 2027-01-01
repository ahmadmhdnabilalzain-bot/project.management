import { COMMERCIAL_AUDIENCE, type ModuleSwitches, type WidgetDefinition } from '@pm/contracts';
import { heldPermissions, type Permission } from '@pm/policy';
import type { RequestPrincipal } from '../../platform/authz/index.js';

export interface Viewer {
  readonly principal: RequestPrincipal;
  readonly permissions: ReadonlySet<Permission>;
}

export function viewerOn(principal: RequestPrincipal, projectId: string): Viewer {
  return { principal, permissions: new Set(heldPermissions(principal, projectId)) };
}

/**
 * Whether the widget exists for this caller. The landing rule (PARTIES.md): a widget the caller
 * cannot fully see is not there at all, rather than there with a hole in it.
 */
export function mayOpen(
  widget: WidgetDefinition,
  { principal, permissions }: Viewer,
  switches: ModuleSwitches,
): boolean {
  if (widget.availableFrom !== 'R1') return false;
  const holds = (permission: string): boolean =>
    switches.isResourceEnabled(permission.split(':')[0] ?? '') &&
    permissions.has(permission as Permission);
  const { allOf, anyOf = [] } = widget.requires;
  if (!allOf.every(holds) || (anyOf.length > 0 && !anyOf.some(holds))) return false;
  // A commercial widget also asks who the company is (L-039): its party type on this project, not
  // its class, which is the same for a developer and its cost consultant. Unknown means no.
  const audience: readonly string[] | undefined = COMMERCIAL_AUDIENCE[widget.id];
  return audience === undefined || audience.includes(principal.partyTypeId ?? '');
}
