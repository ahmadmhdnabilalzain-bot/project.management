/** Which side a party type is on. Kept apart from the example data: the menu needs only this. */
import type { PartyType } from '@pm/contracts';

export type Side = 'client' | 'consultant' | 'contractor' | 'other';

export interface Party {
  readonly side: Side;
  readonly partyType: PartyType;
}

const CLIENT: readonly PartyType[] = ['developer', 'pmc', 'cost_consultant'];

export function sideOf(partyType: PartyType): Side {
  if (CLIENT.includes(partyType)) return 'client';
  if (partyType === 'main_contractor') return 'contractor';
  return partyType.endsWith('consultant') ? 'consultant' : 'other';
}
