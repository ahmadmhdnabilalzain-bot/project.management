/** What a caller may do with a snag now: the one rule for the change and for the screen. */
import type { SnagAction, SnagStatus } from '@pm/contracts';
import type { Permission, Principal } from '@pm/policy';

export interface ActionableSnag {
  readonly status: string;
  readonly ownerOrgId: string;
}

/** The kinds of company whose work a snag can be. */
export const DOING_WORK: ReadonlySet<string> = new Set([
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
]);

const EDITABLE: ReadonlySet<string> = new Set<SnagStatus>(['open', 'assigned']);

/** The company that logged it, while no repair is reported. */
export const isEditableBy = (principal: Principal, snag: ActionableSnag): boolean =>
  snag.ownerOrgId === principal.orgId;
export const isEditableNow = (snag: ActionableSnag): boolean => EDITABLE.has(snag.status);

/** Only a contractor gives work out. */
export const isAssigner = (principal: Principal): boolean => principal.partyType === 'contractor';
export const isAssignableNow = (snag: ActionableSnag): boolean => snag.status === 'open';

/**
 * Only the client waives. Consultants hold the same permission to accept repairs, and a PMC is not
 * the client.
 */
export const isClient = (partyType: string | undefined): boolean => partyType === 'developer';
export const isWaivableNow = (snag: ActionableSnag): boolean => snag.status === 'open';

export function snagActionsFor(
  { principal, partyType }: { principal: Principal; partyType: string | undefined },
  snag: ActionableSnag,
  may: (permission: Permission) => boolean,
): SnagAction[] {
  return [
    ...(isEditableBy(principal, snag) && isEditableNow(snag) && may('snag:edit')
      ? (['edit'] as const)
      : []),
    ...(isAssigner(principal) && isAssignableNow(snag) && may('snag:assign')
      ? (['assign'] as const)
      : []),
    ...(isClient(partyType) && isWaivableNow(snag) && may('snag:close')
      ? (['waive'] as const)
      : []),
  ];
}
