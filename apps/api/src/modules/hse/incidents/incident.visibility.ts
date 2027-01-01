/**
 * Which incidents a caller reads at all (design `04-hse-incidents.md` §9), before the policy
 * narrows by place. The client side, the consultants and the main contractor see every incident.
 * Every other company sees the ones that involve it: it reported them, it employs an injured
 * person, or it owns one of their actions. Subcontractors have no login (L-061), so that rule is met by the other contractors.
 * Every list, read, export and search path asks this one file.
 */
import { partyClassOf, type PartyType } from '@pm/contracts';

const OVERSEERS: ReadonlySet<string> = new Set(['developer', 'consultant']);

export function seesEveryIncident(viewer: { readonly partyTypeId?: string | undefined }): boolean {
  const { partyTypeId } = viewer;
  if (partyTypeId === undefined) return false;
  return partyTypeId === 'main_contractor' || OVERSEERS.has(partyClassOf(partyTypeId as PartyType));
}
